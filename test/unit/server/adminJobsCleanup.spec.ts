import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

type StorageObject = { key: string; lastModified: number }
type CleanupDbRows = {
    setupImages?: { objectKey: string }[]
    setupDraftImages?: { objectKey: string }[]
    users?: { image: string | null }[]
}
type RuntimeGlobal = typeof globalThis & {
    __env__?: {
        STAGE?: string
        R2_PUBLIC_BASE_URL?: string
        LIRIA_OIDC?: { getToken: () => Promise<string> }
    }
}

const publicBaseUrl = 'https://cdn.example.com'
const [oldDate, recentDate] = [
    Date.parse('2026-06-05T00:00:00.000Z'),
    Date.parse('2026-06-07T10:00:00.000Z'),
]
const obj = (key: string, lastModified = oldDate): StorageObject => ({ key, lastModified })
const runtimeGlobal = globalThis as RuntimeGlobal
const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() }
const storage = { copy: vi.fn(), delete: vi.fn(), listAll: vi.fn(), url: vi.fn() }
const discordFetch = vi.fn()
const oidcGetToken = vi.fn()
const defaultUrl = async (key: string) => {
    const base = runtimeGlobal.__env__?.R2_PUBLIC_BASE_URL ?? process.env.R2_PUBLIC_BASE_URL
    if (!base) throw new Error('Storage URL is unavailable')
    return `${base.replace(/\/+$/, '')}/${key}`
}
const asyncIter = (items: StorageObject[]) =>
    (async function* () {
        for (const item of items) yield item
    })()

const arrange = ({
    rows = {},
    setupObjects = [],
    avatarObjects = [],
}: {
    rows?: CleanupDbRows
    setupObjects?: StorageObject[]
    avatarObjects?: StorageObject[]
}) => {
    discordFetch.mockResolvedValue({ ok: true, status: 202 })
    for (const [k, v] of Object.entries({
        logger: () => log,
        createAuditLog: vi.fn(),
        fetch: discordFetch,
        getRuntimeEnvString: (name: string) => {
            const val = runtimeGlobal.__env__?.[name as keyof NonNullable<RuntimeGlobal['__env__']>]
            return typeof val === 'string' ? val : process.env[name]
        },
        useRuntimeConfig: () => ({ cloudflare: {} }),
        useServerFiles: () => storage,
        useDB: () => ({
            delete: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
            query: {
                setupImages: { findMany: vi.fn().mockResolvedValue(rows.setupImages ?? []) },
                setupDraftImages: {
                    findMany: vi.fn().mockResolvedValue(rows.setupDraftImages ?? []),
                },
                users: { findMany: vi.fn().mockResolvedValue(rows.users ?? []) },
            },
        }),
    }))
        vi.stubGlobal(k, v)
    storage.listAll.mockImplementation(({ prefix }: { prefix: string }) =>
        asyncIter(prefix === 'setup/' ? setupObjects : prefix === 'avatar/' ? avatarObjects : []),
    )
}
const runCleanupJob = async (dryRun = false) =>
    (await import('../../../layers/admin/server/utils/jobs/cleanup')).runCleanupJob({ dryRun })

describe('runCleanupJob', () => {
    beforeEach(() => {
        vi.useFakeTimers().setSystemTime(new Date('2026-06-07T12:00:00.000Z'))
        Object.assign(process.env, {
            R2_PUBLIC_BASE_URL: publicBaseUrl,
            STAGE: 'production',
        })
        oidcGetToken.mockReset().mockResolvedValue('oidc-jwt')
        runtimeGlobal.__env__ = {
            STAGE: 'production',
            LIRIA_OIDC: { getToken: oidcGetToken },
        }
        discordFetch.mockReset().mockResolvedValue(undefined)
        for (const fn of [
            storage.copy,
            storage.delete,
            storage.listAll,
            log.error,
            log.info,
            log.warn,
        ])
            fn.mockReset()
        storage.url.mockReset().mockImplementation(defaultUrl)
    })
    afterEach(() => {
        vi.useRealTimers()
        vi.resetModules()
        vi.unstubAllGlobals()
        for (const k of ['R2_PUBLIC_BASE_URL', 'STAGE'] as const)
            Reflect.deleteProperty(process.env, k)
        delete runtimeGlobal.__env__
    })

    it('allows only dry-run and blocks destructive cleanup in development stage', async () => {
        arrange({ setupObjects: [obj('setup/old-orphan.jpg')] })
        runtimeGlobal.__env__ = { STAGE: 'development' }
        await expect(runCleanupJob()).rejects.toMatchObject({ statusCode: 403 })
        expect(storage.listAll).not.toHaveBeenCalled()
        expect((await runCleanupJob(true)).success).toBe(true)
        await expect(runCleanupJob()).rejects.toMatchObject({ statusCode: 403 })
        expect(storage.copy).not.toHaveBeenCalled()
        expect(storage.delete).not.toHaveBeenCalled()
    })

    it.each([
        [
            'keeps referenced setup/avatar images and skips recent orphans',
            {
                rows: {
                    setupImages: [{ objectKey: 'setup/used.jpg' }],
                    setupDraftImages: [{ objectKey: 'setup/draft-used.jpg' }],
                    users: [{ image: `${publicBaseUrl}/avatar/used.jpg` }],
                },
                setupObjects: [
                    obj('setup/used.jpg'),
                    obj('setup/draft-used.jpg'),
                    obj('setup/recent-orphan.jpg', recentDate),
                    obj('setup/old-orphan.jpg'),
                ],
                avatarObjects: [obj('avatar/used.jpg'), obj('avatar/old-orphan.jpg')],
            },
            ['setup/old-orphan.jpg', 'avatar/old-orphan.jpg'],
        ],
        [
            'treats old storage objects as candidates when DB rows are empty',
            { setupObjects: [obj('setup/orphan.jpg')], avatarObjects: [obj('avatar/orphan.jpg')] },
            ['setup/orphan.jpg', 'avatar/orphan.jpg'],
        ],
        [
            'ignores external profile URLs when deriving used R2 keys',
            {
                rows: {
                    users: [
                        { image: 'https://pbs.twimg.com/profile_images/avatar/old-orphan.jpg' },
                    ],
                },
                avatarObjects: [obj('avatar/old-orphan.jpg')],
            },
            ['avatar/old-orphan.jpg'],
        ],
    ])('dry-run %s', async (_, cfg, expected) => {
        arrange(cfg)
        expect((await runCleanupJob(true)).data).toMatchObject({
            candidates: expected,
            wouldDelete: expected,
            totalWouldProcess: expected.length,
        })
        for (const fn of [storage.copy, storage.delete, discordFetch])
            expect(fn).not.toHaveBeenCalled()
    })

    it('resolves local/runtime storage URLs and skips when storage URL is unavailable', async () => {
        const localBase = 'http://localhost:3000/api/_local/files'
        storage.url.mockImplementation(async (k: string) => `${localBase}/${k}`)
        arrange({
            rows: { users: [{ image: `${localBase}/avatar/local-used.jpg` }] },
            avatarObjects: [obj('avatar/local-used.jpg'), obj('avatar/local-orphan.jpg')],
        })
        expect((await runCleanupJob(true)).data).toMatchObject({
            candidates: ['avatar/local-orphan.jpg'],
            totalWouldProcess: 1,
        })

        delete process.env.R2_PUBLIC_BASE_URL
        storage.url.mockImplementation(defaultUrl)
        runtimeGlobal.__env__ = { STAGE: 'production', R2_PUBLIC_BASE_URL: `${publicBaseUrl}/` }
        arrange({
            rows: { setupImages: [{ objectKey: 'setup/used.jpg' }] },
            setupObjects: [obj('setup/used.jpg')],
        })
        expect((await runCleanupJob(true)).data).toMatchObject({
            candidates: [],
            totalWouldProcess: 0,
        })

        runtimeGlobal.__env__ = { STAGE: 'production' }
        storage.listAll.mockClear()
        expect(await runCleanupJob(true)).toMatchObject({
            success: false,
            dryRun: true,
            message: 'Storage public base URL is unavailable. Cleanup skipped.',
            data: { candidates: [], wouldDelete: [], totalWouldProcess: 0 },
        })
        expect(storage.listAll).not.toHaveBeenCalled()
    })

    it('deletes only backed-up images, notifies Discord, and reports partial delete failures', async () => {
        arrange({ setupObjects: [obj('setup/backed-up.jpg'), obj('setup/backup-failed.jpg')] })
        storage.copy.mockImplementation((key: string) =>
            key === 'setup/backup-failed.jpg'
                ? Promise.reject(new Error('copy failed'))
                : Promise.resolve(),
        )
        storage.delete.mockResolvedValue({ results: ['setup/backed-up.jpg'] })
        const first = await runCleanupJob()
        expect(storage.delete).toHaveBeenCalledWith(['setup/backed-up.jpg'], expect.any(Object))
        expect(first.data).toMatchObject({
            candidates: ['setup/backed-up.jpg', 'setup/backup-failed.jpg'],
            backedUp: ['setup/backed-up.jpg'],
            backupFailed: ['setup/backup-failed.jpg'],
            skippedBecauseBackupFailed: ['setup/backup-failed.jpg'],
            successfulDeletes: ['setup/backed-up.jpg'],
            totalProcessed: 2,
            backupFailures: [{ key: 'setup/backup-failed.jpg', error: 'copy failed' }],
        })
        expect(discordFetch).toHaveBeenCalledWith('https://discord.liria.me/v1/notify', {
            method: 'POST',
            headers: { Authorization: 'Bearer oidc-jwt', 'content-type': 'application/json' },
            body: expect.any(String),
            signal: expect.any(AbortSignal),
            redirect: 'error',
        })
        const firstCallInit = discordFetch.mock.calls[0]?.[1] as { body?: string } | undefined
        const sentPayload = JSON.parse(firstCallInit?.body ?? '') as Record<string, unknown>
        expect(sentPayload).toMatchObject({
            topic: 'cleanup',
            severity: 'warning',
            title: 'Avatio Data Cleanup [production]',
            body: 'Cleanup completed.',
            url: 'https://avatio.me/admin',
        })

        runtimeGlobal.__env__ = { STAGE: 'production' }
        discordFetch.mockClear()
        arrange({ setupObjects: [obj('setup/deleted.jpg'), obj('setup/delete-failed.jpg')] })
        storage.copy.mockResolvedValue(undefined)
        storage.delete.mockResolvedValue({
            results: ['setup/deleted.jpg'],
            errors: [{ key: 'setup/delete-failed.jpg', error: new Error('delete failed') }],
        })
        expect((await runCleanupJob()).data).toMatchObject({
            successfulDeletes: ['setup/deleted.jpg'],
            failedDeletes: [{ key: 'setup/delete-failed.jpg', error: 'delete failed' }],
            totalProcessed: 2,
        })
        expect(discordFetch).not.toHaveBeenCalled()
        expect(log.error).toHaveBeenCalledWith(
            'Failed to delete image:',
            'setup/delete-failed.jpg',
            expect.any(Error),
        )
    })

    it('aborts on storage listing failure, caps deletes at 200, and skips newly referenced objects on pre-delete re-check', async () => {
        arrange({})
        storage.listAll.mockImplementationOnce(() => {
            throw new Error('R2 list unavailable')
        })
        expect(await runCleanupJob()).toMatchObject({
            success: false,
            message: 'Storage listing failed. Cleanup aborted.',
        })
        expect(storage.delete).not.toHaveBeenCalled()

        const many = Array.from({ length: 205 }, (_, i) => obj(`setup/orphan-${i}.jpg`))
        arrange({ setupObjects: many })
        storage.copy.mockResolvedValue(undefined)
        storage.delete.mockResolvedValue({ results: [] })
        const capped = await runCleanupJob(true)
        expect(capped.data.totalWouldProcess).toBe(200)
        expect(capped.data).toMatchObject({ truncated: true })
    })
})
