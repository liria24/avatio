import { and, eq, inArray } from 'drizzle-orm'
import { setupImages } from '~~/database/schema'

interface ResolveSetupImageDataOptions {
    userId: string
    setupId?: string
    images?: string[]
    imageMetadata?: Record<string, SetupImageMetadata>
}

export const withSetupImageUrls = async <
    T extends { id?: string | number; stableId: string; position?: number; objectKey: string },
>(
    images: T[],
    storage = useServerFiles(),
) =>
    Promise.all(
        [...images]
            .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
            .map(async ({ id: _id, stableId, position = 0, ...image }) => ({
                ...image,
                id: stableId,
                position,
                url: await storage.url(image.objectKey),
            })),
    )

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const SAFE_IMAGE_FILENAME_RE = '[A-Za-z0-9_-]+\\.(?:jpe?g|png|webp)'

export const isUserSetupImageKey = (objectKey: string, userId: string) => {
    if (!userId || userId.includes('/') || userId.includes('..')) return false
    return new RegExp(`^setup/${escapeRegExp(userId)}/${SAFE_IMAGE_FILENAME_RE}$`).test(objectKey)
}

export const isUserAvatarImageKey = (objectKey: string, userId: string) => {
    if (!userId || userId.includes('/') || userId.includes('..')) return false
    return new RegExp(`^avatar/${escapeRegExp(userId)}/${SAFE_IMAGE_FILENAME_RE}$`).test(objectKey)
}

const extractStorageKeyFromUrl = async (
    url: string,
    storage = useServerFiles(),
): Promise<string | null> => {
    if (!isSafeHttpUrl(url)) return null
    let parsed: URL
    let probeUrl: URL
    try {
        parsed = new URL(url)
        probeUrl = new URL(await storage.url('probe'))
    } catch {
        return null
    }
    if (parsed.origin !== probeUrl.origin || parsed.search || parsed.hash) return null
    const basePath = probeUrl.pathname.replace(/probe$/, '')
    if (!parsed.pathname.startsWith(basePath)) return null
    try {
        const decoded = decodeURIComponent(parsed.pathname.slice(basePath.length))
        return decoded && !decoded.includes('..') && !decoded.startsWith('/') ? decoded : null
    } catch {
        return null
    }
}

export const isOwnedAvatarUrl = async (
    url: string,
    userId: string,
    storage = useServerFiles(),
): Promise<boolean> => {
    const objectKey = await extractStorageKeyFromUrl(url, storage)
    if (!objectKey || !isUserAvatarImageKey(objectKey, userId)) return false
    if (typeof storage.head === 'function') {
        const head = await storage.head(objectKey).catch(() => null)
        if (!head) return false
        if (head.metadata?.uploaderId && head.metadata.uploaderId !== userId) return false
    }
    return true
}

interface HeadCapableStorage {
    head?: (key: string) => Promise<{
        type?: string
        size?: number
        etag?: string
        metadata?: Record<string, string>
    } | null>
}

export const resolveSetupImageData = async (
    db: ReturnType<typeof useDB>,
    { userId, setupId, images = [], imageMetadata }: ResolveSetupImageDataOptions,
) => {
    if (!images.length) return []
    const getObjectKey = (url: string) =>
        imageMetadata?.[url]?.objectKey ?? (url.includes('://') ? null : url)
    const objectKeys = images.map(getObjectKey).filter((k): k is string => Boolean(k))
    if (new Set(objectKeys).size !== objectKeys.length)
        throw serverError.badRequest({ responseMessage: 'Duplicate setup image.' })

    const existingImages =
        setupId && objectKeys.length
            ? await db
                  .select({
                      id: setupImages.id,
                      stableId: setupImages.stableId,
                      objectKey: setupImages.objectKey,
                      width: setupImages.width,
                      height: setupImages.height,
                      themeColors: setupImages.themeColors,
                      contentType: setupImages.contentType,
                      size: setupImages.size,
                      etag: setupImages.etag,
                  })
                  .from(setupImages)
                  .where(
                      and(
                          eq(setupImages.setupId, setupId),
                          inArray(setupImages.objectKey, objectKeys),
                      ),
                  )
            : []
    const existingByKey = new Map(existingImages.map((img) => [img.objectKey, img]))

    const claimedKeys = objectKeys.length
        ? await db
              .select({ objectKey: setupImages.objectKey, setupId: setupImages.setupId })
              .from(setupImages)
              .where(inArray(setupImages.objectKey, objectKeys))
        : []
    if (claimedKeys.some((c) => c.setupId !== setupId))
        throw serverError.badRequest({
            responseMessage: 'Setup image belongs to another setup.',
        })

    let storage: HeadCapableStorage | null = null
    try {
        storage = typeof useServerFiles === 'function' ? useServerFiles() : null
    } catch {
        storage = null
    }

    const resolvedImages = await Promise.all(
        images.map(async (url, position) => {
            const meta = imageMetadata?.[url]
            const objectKey = getObjectKey(url)
            const existing = objectKey ? existingByKey.get(objectKey) : undefined
            if (existing) return { ...existing, position }
            if (!meta)
                throw serverError.badRequest({
                    responseMessage: 'Image metadata is required for uploaded setup images.',
                })
            if (!isUserSetupImageKey(meta.objectKey, userId))
                throw serverError.badRequest({ responseMessage: 'Invalid image key.' })

            let width = meta.width
            let height = meta.height
            let contentType = meta.contentType ?? null
            let size = meta.size ?? null
            let etag = meta.etag ?? null

            if (storage && typeof storage.head === 'function') {
                const head = await storage.head(meta.objectKey).catch(() => null)
                if (!head)
                    throw serverError.badRequest({
                        responseMessage: 'Uploaded setup image not found.',
                    })
                if (head.metadata?.uploaderId && head.metadata.uploaderId !== userId)
                    throw serverError.badRequest({ responseMessage: 'Invalid image key.' })
                if (head.metadata?.scope && head.metadata.scope !== 'setup')
                    throw serverError.badRequest({ responseMessage: 'Invalid image scope.' })
                const metaWidth = Number(head.metadata?.width)
                const metaHeight = Number(head.metadata?.height)
                if (Number.isInteger(metaWidth) && metaWidth >= 1 && metaWidth <= 8192)
                    width = metaWidth
                if (Number.isInteger(metaHeight) && metaHeight >= 1 && metaHeight <= 8192)
                    height = metaHeight
                contentType = head.type ?? contentType
                size = head.size ?? size
                etag = head.etag ?? etag
            }

            return {
                id: undefined,
                stableId: meta.id ?? crypto.randomUUID(),
                position,
                objectKey: meta.objectKey,
                width,
                height,
                themeColors: meta.themeColors?.length ? meta.themeColors : null,
                contentType,
                size,
                etag,
            }
        }),
    )

    const stableIds = resolvedImages.map((img) => img.stableId)
    if (new Set(stableIds).size !== stableIds.length)
        throw serverError.badRequest({ responseMessage: 'Duplicate setup image ID.' })
    const claimed = await db
        .select({ stableId: setupImages.stableId, setupId: setupImages.setupId })
        .from(setupImages)
        .where(inArray(setupImages.stableId, stableIds))
    if (claimed.some((c) => c.setupId !== setupId))
        throw serverError.badRequest({
            responseMessage: 'Setup image ID belongs to another setup.',
        })
    return resolvedImages
}
