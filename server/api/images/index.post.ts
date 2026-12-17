import type { ReadableStream as CloudflareReadableStream } from '@cloudflare/workers-types'
import { nanoid } from 'nanoid'
import { createError, getHeader } from 'nitro/h3'
import { z } from 'zod'

const log = logger('/api/images:POST')
const MAX_UPLOAD_BODY_BYTES = 6 * 1024 * 1024
const MAX_IMAGE_PIXELS = 25_000_000
const formData = z.object({
    blob: z
        .instanceof(Blob, { message: 'Blob is required' })
        .refine((b) => b.size > 0 && b.size <= 5 * 1024 * 1024, {
            message: 'Image must be between 1 byte and 5MB.',
        }),
    path: z.enum(IMAGE_UPLOAD_PATHS),
})
const extensionByContentType = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
} as const

type SupportedImageMime = keyof typeof extensionByContentType

const hasSupportedMagicBytes = (bytes: Uint8Array): boolean => {
    if (bytes.byteLength < 12) return false
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    const isPng =
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
    const isWebp =
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
    return isJpeg || isPng || isWebp
}

const streamFromBytes = (bytes: ArrayBuffer) =>
    new Blob([new Uint8Array(bytes)]).stream() as unknown as CloudflareReadableStream<Uint8Array>

export default authedSessionEventHandler(async ({ event, session, db }) => {
    await enforceRateLimit({
        binding: 'RATE_LIMIT_IMAGE',
        key: `images:${session.user.id}`,
        event,
    })

    const contentLength = Number(getHeader(event, 'content-length') ?? 0)
    if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BODY_BYTES)
        throw createError({
            statusCode: 413,
            statusMessage: 'Payload Too Large',
            message: 'Upload payload is too large.',
        })

    const { blob, path } = await validateFormData(formData)
    const bytes = await blob.arrayBuffer()
    if (!hasSupportedMagicBytes(new Uint8Array(bytes)))
        throw serverError.badRequest({ responseMessage: 'Unsupported or corrupt image data.' })

    const images = import.meta.dev ? undefined : getRuntimeEnv(event).IMAGES
    if (
        !import.meta.dev &&
        (!images || typeof images.info !== 'function' || typeof images.input !== 'function')
    )
        throw serverError.internalServerError({
            responseMessage: 'Image processing service is unavailable.',
        })

    let info: { contentType: string; width: number | undefined; height: number | undefined }
    let sampleBytes: ArrayBuffer | Uint8Array
    let cleanUploadBytes: Uint8Array
    try {
        if (import.meta.dev) {
            const processed = await (
                await import('~~/server/utils/setups/imageProcessing.local')
            ).processLocalUploadImage(bytes)
            info = processed
            sampleBytes = processed.sample
            cleanUploadBytes = processed.output
        } else {
            const imageInfo = await images!.info(streamFromBytes(bytes))
            info = {
                contentType: imageInfo.format,
                width: 'width' in imageInfo ? imageInfo.width : undefined,
                height: 'height' in imageInfo ? imageInfo.height : undefined,
            }
            if (!(info.contentType in extensionByContentType))
                throw serverError.badRequest({ responseMessage: 'Unsupported image type.' })
            if (
                !Number.isInteger(info.width) ||
                !Number.isInteger(info.height) ||
                info.width! < 1 ||
                info.height! < 1 ||
                info.width! > 8192 ||
                info.height! > 8192 ||
                info.width! * info.height! > MAX_IMAGE_PIXELS
            )
                throw serverError.badRequest({ responseMessage: 'Image dimensions are invalid.' })

            const format = info.contentType as SupportedImageMime
            const [sampleResult, cleanResult] = await Promise.all([
                images!
                    .input(streamFromBytes(bytes))
                    .transform({ width: 96, height: 96, fit: 'scale-down' })
                    .output({ format: 'image/png' }),
                images!
                    .input(streamFromBytes(bytes))
                    .transform({ width: info.width!, height: info.height!, fit: 'scale-down' })
                    .output({ format }),
            ])
            const [sampleBuf, cleanBuf] = await Promise.all([
                sampleResult.response().arrayBuffer(),
                cleanResult.response().arrayBuffer(),
            ])
            sampleBytes = sampleBuf
            cleanUploadBytes = new Uint8Array(cleanBuf)
        }
    } catch (error) {
        if (error && typeof error === 'object' && 'statusCode' in error) throw error
        throw serverError.badRequest({ responseMessage: 'Invalid image data.' })
    }

    const { contentType, width, height } = info
    if (!(contentType in extensionByContentType))
        throw serverError.badRequest({ responseMessage: 'Unsupported image type.' })
    if (
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width! < 1 ||
        height! < 1 ||
        width! > 8192 ||
        height! > 8192 ||
        width! * height! > MAX_IMAGE_PIXELS
    )
        throw serverError.badRequest({ responseMessage: 'Image dimensions are invalid.' })

    const { colors } = await extractImageColors(sampleBytes)
    const objectKey = `${path}/${session.user.id}/${nanoid(16)}.${extensionByContentType[contentType as SupportedImageMime]}`
    const storage = useServerFiles()
    const uploadCopy = new Uint8Array(cleanUploadBytes.byteLength)
    uploadCopy.set(cleanUploadBytes)
    const cleanBlob = new Blob([uploadCopy.buffer], { type: contentType })
    const uploaded = await storage
        .upload(objectKey, cleanBlob, {
            contentType,
            cacheControl: IMMUTABLE_IMAGE_CACHE_CONTROL,
            metadata: {
                uploaderId: session.user.id,
                scope: path,
                width: String(width!),
                height: String(height!),
            },
        })
        .catch(() => {
            throw serverError.internalServerError()
        })
    const url = await storage.url(objectKey)
    await createAuditLog(db, {
        userId: session.user.id,
        action: 'image_upload_complete',
        targetType: 'image',
        targetId: objectKey,
        details: JSON.stringify({
            contentType,
            size: uploaded.size ?? cleanBlob.size,
            etag: uploaded.etag,
        }),
    })
    log.info('Image processed and uploaded successfully:', objectKey)
    return {
        objectKey,
        url,
        width: width!,
        height: height!,
        themeColors: colors,
        contentType,
        size: uploaded.size ?? cleanBlob.size,
        etag: uploaded.etag ?? null,
    }
})
