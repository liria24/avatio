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

export const isUserSetupImageKey = (objectKey: string, userId: string) =>
    objectKey.startsWith(`setup/${userId}/`)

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

    const resolvedImages = images.map((url, position) => {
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
        return {
            id: undefined,
            stableId: meta.id ?? crypto.randomUUID(),
            position,
            objectKey: meta.objectKey,
            width: meta.width,
            height: meta.height,
            themeColors: meta.themeColors?.length ? meta.themeColors : null,
            contentType: meta.contentType ?? null,
            size: meta.size ?? null,
            etag: meta.etag ?? null,
        }
    })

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
