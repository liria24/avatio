import { Buffer } from 'node:buffer'

import { createIPX } from 'ipx'

const contentTypeByFormat = {
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
} as const

export const processLocalUploadImage = async (bytes: ArrayBuffer | Uint8Array) => {
    const data = Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes)
    const result = await createIPX({
        storage: { name: 'upload', getMeta: () => ({}), getData: () => data },
        maxOutputDimension: 8192,
        sharpOptions: { limitInputPixels: 8192 * 8192 },
    })('upload', { width: 96, height: 96, fit: 'inside', format: 'png' }).process()
    const format = result.meta?.type
    return {
        contentType:
            format && format in contentTypeByFormat
                ? contentTypeByFormat[format as keyof typeof contentTypeByFormat]
                : (format ?? ''),
        width: result.meta?.width,
        height: result.meta?.height,
        sample:
            typeof result.data === 'string' ? new TextEncoder().encode(result.data) : result.data,
    }
}
