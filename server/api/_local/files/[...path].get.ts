import { z } from 'zod'

/** Development-only read path for files-sdk's local filesystem. */
export default promiseEventHandler(async ({ event }) => {
    if (!import.meta.dev) throw createError({ statusCode: 404, statusMessage: 'Not Found' })
    const { path: rawPath } = await validateParams(z.object({ path: z.string().min(1) }))

    let key: string
    try {
        key = decodeURIComponent(rawPath)
    } catch {
        throw createError({ statusCode: 400, statusMessage: 'Invalid object path' })
    }
    if (
        !key ||
        key.startsWith('/') ||
        key.includes('..') ||
        key.includes('\\') ||
        key.includes(':') ||
        Array.from(key).some((c) => c.charCodeAt(0) < 32) ||
        key.endsWith('.meta.json')
    )
        throw createError({ statusCode: 400, statusMessage: 'Invalid object path' })

    const file = await useServerFiles()
        .download(key)
        .catch(() => {
            throw createError({ statusCode: 404, statusMessage: 'Object not found' })
        })
    setResponseHeaders(event, {
        'Content-Type': file.type || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Length': String(file.size),
        ...(file.etag && { ETag: file.etag }),
    })
    return file.stream()
})
