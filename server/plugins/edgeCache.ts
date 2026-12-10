import type { H3Event } from 'nitro/h3'

const STRIPPED_HEADERS = new Set(['cache-control', 'cloudflare-cdn-cache-control', 'cache-tag'])

const withoutCacheHeaders = (headers: Record<string, string>, preserveVary = false) =>
    Object.fromEntries(
        Object.entries(headers).filter(([key]) => {
            const k = key.toLowerCase()
            return !STRIPPED_HEADERS.has(k) && (preserveVary || k !== 'vary')
        }),
    )

const applyPublicDocumentCache = (
    response: { statusCode?: number; headers?: Record<string, string> },
    event: H3Event,
) => {
    const headers = response.headers ?? {}
    const cacheHeaders = getDocumentCacheHeaders(
        getRequestURL(event).pathname,
        response.statusCode ?? 200,
        event.req?.headers.get('cookie') ?? event.headers?.get('cookie'),
    )
    const isNoStore = cacheHeaders['Cache-Control'] === NO_STORE_CACHE_CONTROL
    response.headers = { ...withoutCacheHeaders(headers, isNoStore), ...cacheHeaders }
}

export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook('render:response', (response, context) =>
        applyPublicDocumentCache(response, context.event),
    )
    nitroApp.hooks.hook('response', (res) => {
        if (!res.headers.get('Cloudflare-CDN-Cache-Control'))
            res.headers.set('Cache-Control', NO_STORE_CACHE_CONTROL)
    })
})
