import { Buffer } from 'node:buffer'

import { createIPX } from 'ipx'

const contentTypeByFormat = {
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
} as const

const ipxFormatByType = {
    jpeg: 'jpeg',
    jpg: 'jpeg',
    png: 'png',
    webp: 'webp',
} as const

const MAX_PIXELS = 25_000_000

const toUint8Array = (data: string | Uint8Array): Uint8Array =>
    typeof data === 'string' ? new TextEncoder().encode(data) : data

export const processLocalUploadImage = async (bytes: ArrayBuffer | Uint8Array) => {
    const data = Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes)
    const ipx = createIPX({
        storage: { name: 'upload', getMeta: () => ({}), getData: () => data },
        maxOutputDimension: 8192,
        sharpOptions: { limitInputPixels: MAX_PIXELS },
    })
    const sampleResult = await ipx('upload', {
        width: 96,
        height: 96,
        fit: 'inside',
        format: 'png',
    }).process()
    const format = sampleResult.meta?.type
    const width = sampleResult.meta?.width
    const height = sampleResult.meta?.height
    if (
        !format ||
        !(format in ipxFormatByType) ||
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width! < 1 ||
        height! < 1 ||
        width! > 8192 ||
        height! > 8192 ||
        width! * height! > MAX_PIXELS
    )
        throw new Error('Invalid or unsupported image dimensions.')

    // Re-encode full image through IPX/Sharp to strip EXIF/GPS metadata.
    const cleanResult = await ipx('upload', {
        format: ipxFormatByType[format as keyof typeof ipxFormatByType],
    }).process()

    return {
        contentType: contentTypeByFormat[format as keyof typeof contentTypeByFormat],
        width: width!,
        height: height!,
        sample: toUint8Array(sampleResult.data),
        output: toUint8Array(cleanResult.data),
    }
}
