import { lt } from 'drizzle-orm'
import { createError } from 'nitro/h3'
import { idempotencyRequests, publisherVerificationChallenges } from '~~/database/schema'

const cleanupLog = logger('/api/admin/job/cleanup')
const STORAGE_CONCURRENCY = 8
const BACKUP_PREFIX = 'backup'
const MAX_DELETES_PER_RUN = 200
const BACKUP_RETENTION_DAYS = 30

interface ImageInfo {
    key: string
    lastModified: Date
}

const extractStorageKey = (url: string, base: URL): string | null => {
    try {
        const parsed = new URL(url)
        if (parsed.origin !== base.origin) return null
        const basePath = base.pathname.replace(/\/+$/, '')
        if (basePath && !parsed.pathname.startsWith(`${basePath}/`)) return null
        const key = parsed.pathname.slice(basePath.length).replace(/^\/+/, '')
        return key ? decodeURIComponent(key) : null
    } catch {
        return null
    }
}

const toStorageKeys = (urls: string[], base: URL) =>
    new Set(
        urls
            .map((u) => (u.includes('://') ? extractStorageKey(u, base) : u))
            .filter((k): k is string => k !== null),
    )

const getStorageObjects = async (
    storage: ReturnType<typeof useServerFiles>,
    prefix: string,
): Promise<ImageInfo[]> => {
    const items: ImageInfo[] = []
    for await (const obj of storage.listAll({ prefix: `${prefix}/` }))
        items.push({ key: obj.key, lastModified: new Date(obj.lastModified ?? 0) })
    return items
}

const copyWithConcurrency = async (
    storage: ReturnType<typeof useServerFiles>,
    images: ImageInfo[],
    backupDate: string,
) => {
    const backedUp: string[] = []
    const backupFailures: { key: string; error: string }[] = []
    let cursor = 0
    await Promise.all(
        Array.from({ length: Math.min(STORAGE_CONCURRENCY, images.length) }, async () => {
            while (cursor < images.length) {
                const image = images[cursor++]!
                try {
                    await storage.copy(image.key, `${BACKUP_PREFIX}/${backupDate}/${image.key}`)
                    backedUp.push(image.key)
                } catch (error) {
                    cleanupLog.warn('Failed to backup image before deletion:', image.key, error)
                    backupFailures.push({
                        key: image.key,
                        error: error instanceof Error ? error.message : String(error),
                    })
                }
            }
        }),
    )
    return { backedUp, backupFailures }
}

const collectReferencedKeys = async (db: ReturnType<typeof useDB>, baseUrl: URL) => {
    const [setupImgs, draftImgs, userImgs] = await Promise.all([
        db.query.setupImages.findMany({ columns: { objectKey: true } }),
        db.query.setupDraftImages.findMany({ columns: { objectKey: true } }),
        db.query.users.findMany({ columns: { image: true } }),
    ])
    const usedSetup = toStorageKeys(
        [...setupImgs.map((i) => i.objectKey), ...draftImgs.map((i) => i.objectKey)],
        baseUrl,
    )
    const usedAvatar = toStorageKeys(
        userImgs.map((u) => u.image).filter((img): img is string => Boolean(img?.trim())),
        baseUrl,
    )
    return { usedSetup, usedAvatar }
}

const formatListField = (name: string, lines: string[]) =>
    lines.length ? [{ name, value: lines.join('\n').slice(0, 1024), inline: false }] : []

export const runCleanupJob = async ({
    dryRun = false,
    actorUserId = null,
}: {
    dryRun?: boolean
    actorUserId?: string | null
} = {}) => {
    const stageConfig = getRuntimeStageConfig()
    const stage = stageConfig.production ? 'production' : 'development'
    if (!dryRun && !import.meta.dev && !stageConfig.features.cleanup)
        throw createError({ statusCode: 403, message: 'Development cleanup is dry-run only.' })

    const now = new Date()
    const thresholdDate = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const backupExpiryDate = new Date(now.getTime() - BACKUP_RETENTION_DAYS * 24 * 60 * 60 * 1000)
    const db = useDB()

    // Layer 1: Independent DB TTL cleanup runs even if storage is unavailable.
    if (!dryRun) {
        await Promise.all([
            db
                .delete(idempotencyRequests)
                .where(lt(idempotencyRequests.expiresAt, now))
                .catch((error) => cleanupLog.warn('Idempotency TTL cleanup failed:', error)),
            db
                .delete(publisherVerificationChallenges)
                .where(lt(publisherVerificationChallenges.expiresAt, now))
                .catch((error) => cleanupLog.warn('Challenge TTL cleanup failed:', error)),
        ])
    }

    const initStorage = async () => {
        try {
            const s = useServerFiles()
            return { storage: s, baseUrl: new URL('.', await s.url('cleanup')) }
        } catch {
            return null
        }
    }
    const resolved = await initStorage()
    if (!resolved) {
        const message = 'Storage public base URL is unavailable. Cleanup skipped.'
        cleanupLog.error(message)
        return dryRun
            ? {
                  success: false,
                  dryRun: true,
                  message,
                  data: {
                      candidates: [],
                      wouldDelete: [],
                      wouldBackupTo: [],
                      totalWouldProcess: 0,
                  },
              }
            : {
                  success: false,
                  message,
                  data: {
                      candidates: [],
                      backedUp: [],
                      backupFailed: [],
                      backupFailures: [],
                      skippedBecauseBackupFailed: [],
                      successfulDeletes: [],
                      failedDeletes: [],
                      totalProcessed: 0,
                  },
              }
    }
    const { storage, baseUrl } = resolved

    // Layer 2: Abort R2 cleanup completely if storage listing fails.
    let allSetup: ImageInfo[]
    let allAvatar: ImageInfo[]
    try {
        ;[allSetup, allAvatar] = await Promise.all([
            getStorageObjects(storage, 'setup'),
            getStorageObjects(storage, 'avatar'),
        ])
    } catch (error) {
        const message = 'Storage listing failed. Cleanup aborted.'
        cleanupLog.error(message, error)
        return dryRun
            ? {
                  success: false,
                  dryRun: true,
                  message,
                  data: {
                      candidates: [],
                      wouldDelete: [],
                      wouldBackupTo: [],
                      totalWouldProcess: 0,
                  },
              }
            : {
                  success: false,
                  message,
                  data: {
                      candidates: [],
                      backedUp: [],
                      backupFailed: [],
                      backupFailures: [],
                      skippedBecauseBackupFailed: [],
                      successfulDeletes: [],
                      failedDeletes: [],
                      totalProcessed: 0,
                  },
              }
    }

    const { usedSetup, usedAvatar } = await collectReferencedKeys(db, baseUrl)
    // Layer 6: Log summary counts without dumping full key lists.
    cleanupLog.info('Cleanup inventory summary:', {
        usedSetupCount: usedSetup.size,
        usedAvatarCount: usedAvatar.size,
        storageSetupCount: allSetup.length,
        storageAvatarCount: allAvatar.length,
    })

    const stale = (objs: ImageInfo[], used: Set<string>) =>
        objs.filter((i) => !used.has(i.key) && i.lastModified < thresholdDate)
    const totalStale = [...stale(allSetup, usedSetup), ...stale(allAvatar, usedAvatar)].sort(
        (a, b) => a.lastModified.getTime() - b.lastModified.getTime(),
    )
    // Layer 3: Cap deletions per run.
    const allImages = totalStale.slice(0, MAX_DELETES_PER_RUN)
    const candidates = allImages.map((i) => i.key)
    const today = now.toISOString().slice(0, 10)

    if (dryRun) {
        cleanupLog.info(`[DRY RUN] Would delete ${allImages.length} image(s)`)
        return {
            success: true,
            dryRun: true,
            message: 'Dry run completed. No images were deleted.',
            data: {
                candidates,
                wouldDelete: candidates,
                wouldBackupTo: candidates.map((k) => `${BACKUP_PREFIX}/${today}/${k}`),
                totalWouldProcess: allImages.length,
                truncated: totalStale.length > MAX_DELETES_PER_RUN,
            },
        }
    }

    const { backedUp, backupFailures } = await copyWithConcurrency(storage, allImages, today)
    const backedUpSet = new Set(backedUp)

    // Layer 4: Re-verify DB references immediately prior to deleting backed-up keys.
    const freshRefs = allImages.length ? await collectReferencedKeys(db, baseUrl) : null
    const toDelete = allImages.filter(
        (i) =>
            backedUpSet.has(i.key) &&
            !freshRefs?.usedSetup.has(i.key) &&
            !freshRefs?.usedAvatar.has(i.key),
    )
    const backupFailed = backupFailures.map((f) => f.key)
    cleanupLog.info('Deleting confirmed stale images:', toDelete.length)

    const deleteResults = toDelete.length
        ? await storage.delete(
              toDelete.map((i) => i.key),
              { concurrency: STORAGE_CONCURRENCY },
          )
        : { results: [] as string[], errors: undefined }
    const failedDeletes = (deleteResults.errors ?? []).map(({ key, error }) => {
        cleanupLog.error('Failed to delete image:', key, error)
        return { key, error: error.message || 'Unknown error' }
    })

    // Layer 5: Retain backup/ objects for 30 days and GC expired backups (subject to cap).
    let expiredBackupsDeleted = 0
    try {
        const backupObjects = await getStorageObjects(storage, BACKUP_PREFIX)
        const expiredKeys = backupObjects
            .filter((obj) => {
                if (obj.lastModified < backupExpiryDate) return true
                const datePart = obj.key.slice(BACKUP_PREFIX.length + 1).split('/')[0]
                if (datePart && /^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
                    const parsed = Date.parse(`${datePart}T00:00:00.000Z`)
                    return Number.isFinite(parsed) && parsed < backupExpiryDate.getTime()
                }
                return false
            })
            .slice(0, MAX_DELETES_PER_RUN)
            .map((obj) => obj.key)
        if (expiredKeys.length) {
            const gcResult = await storage.delete(expiredKeys, {
                concurrency: STORAGE_CONCURRENCY,
            })
            expiredBackupsDeleted = gcResult.results.length
        }
    } catch (error) {
        cleanupLog.warn('Backup retention GC skipped:', error)
    }

    const message = 'Cleanup completed.'
    if (allImages.length > 0)
        await sendAdminDiscordMessage({
            embeds: [
                {
                    title: `Avatio Data Cleanup [${stage}]`,
                    description: message,
                    color: 0xeeeeee,
                    timestamp: new Date().toISOString(),
                    fields: [
                        { name: 'Total Processed', value: String(allImages.length), inline: true },
                        { name: 'Backed Up', value: String(backedUp.length), inline: true },
                        {
                            name: 'Successfully Deleted',
                            value: String(deleteResults.results.length),
                            inline: true,
                        },
                        { name: 'Failed', value: String(failedDeletes.length), inline: true },
                        ...formatListField('Skipped Because Backup Failed', backupFailed),
                        ...formatListField(
                            'Backup Failed',
                            backupFailures.map((f) => `${f.key}: ${f.error}`),
                        ),
                        ...formatListField(
                            'Failed Images',
                            failedDeletes.map((f) => `${f.key}: ${f.error}`),
                        ),
                    ],
                    author: {
                        name: 'Avatio',
                        url: 'https://avatio.me',
                        icon_url: 'https://avatio.me/icon_outlined.png',
                    },
                },
            ],
        }).catch((error) => cleanupLog.error('Failed to send Discord notification:', error))

    await createAuditLog(db, {
        userId: actorUserId,
        action: 'cleanup',
        targetType: 'image',
        details: JSON.stringify({
            totalProcessed: allImages.length,
            backedUp: backedUp.length,
            deleted: deleteResults.results.length,
            failed: failedDeletes.length,
            expiredBackupsDeleted,
        }),
    })

    return {
        success: true,
        message,
        data: {
            candidates,
            backedUp,
            backupFailed,
            backupFailures,
            skippedBecauseBackupFailed: backupFailed,
            successfulDeletes: deleteResults.results,
            failedDeletes,
            totalProcessed: allImages.length,
            expiredBackupsDeleted,
            truncated: totalStale.length > MAX_DELETES_PER_RUN,
        },
    }
}
