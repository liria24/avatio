import type { H3Event } from 'nitro/h3'

const STRIPPED_HEADERS = new Set(['cache-control', 'cloudflare-cdn-cache-control', 'cache-tag'])

const withoutCacheHeaders = (headers: Record<string, string>, preserveVary = false) =>
    Object.fromEntries(
        Object.entries(headers).filter(([key]) => {
            const k = key.toLowerCase()
            return !STRIPPED_HEADERS.has(k) && (preserveVary || k !== 'vary')
        }),
    )

const getHeaderIgnoreCase = (headers: Record<string, string>, target: string) => {
    for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === target) return v
    return undefined
}

const applyPublicDocumentCache = (
    response: { statusCode?: number; headers?: Record<string, string> },
    event: H3Event,
) => {
    const headers = response.headers ?? {}
    const reqHeaders = event.req?.headers ?? event.headers
    const cacheHeaders = getDocumentCacheHeaders(
        getRequestURL(event).pathname,
        response.statusCode ?? 200,
        reqHeaders?.get('cookie'),
        reqHeaders?.get('authorization'),
        getHeaderIgnoreCase(headers, 'set-cookie'),
    )
    const isNoStore = cacheHeaders['Cache-Control'] === NO_STORE_CACHE_CONTROL
    response.headers = { ...withoutCacheHeaders(headers, isNoStore), ...cacheHeaders }
}

export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook('render:response', (response, context) =>
        applyPublicDocumentCache(response, context.event),
    )
    nitroApp.hooks.hook('response', (res, event) => {
        const reqHeaders = (event as H3Event)?.req?.headers
        const hasVaryCookie = (res.headers.get('Vary') ?? '')
            .split(',')
            .some((value) => value.trim().toLowerCase() === 'cookie')
        const isPrivateRequestOrResponse =
            Boolean(res.headers.get('Set-Cookie')) ||
            Boolean(reqHeaders?.get('authorization')?.trim()) ||
            (hasVaryCookie && hasBetterAuthSessionCookie(reqHeaders?.get('cookie')))
        if (isPrivateRequestOrResponse) {
            res.headers.delete('Cloudflare-CDN-Cache-Control')
            res.headers.delete('Cache-Tag')
            res.headers.set('Cache-Control', NO_STORE_CACHE_CONTROL)
            return
        }
        if (!res.headers.get('Cloudflare-CDN-Cache-Control'))
            res.headers.set('Cache-Control', NO_STORE_CACHE_CONTROL)
    })
})
