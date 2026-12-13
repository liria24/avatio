import type { H3Event } from 'nitro/h3'

const stripLocalePrefix = (path: string) => {
    for (const locale of prefixedI18nLocales) {
        const prefix = `/${locale.toLowerCase()}`
        if (path === prefix) return '/'
        if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length) || '/'
    }
    return path
}

const HTML_CSP = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://images.avatio.me https://images-dev.avatio.me https://github.com https://avatars.githubusercontent.com https://booth.pximg.net https://s2.booth.pm https://pbs.twimg.com https://liria.me",
    "font-src 'self' data:",
    import.meta.dev
        ? "connect-src 'self' ws: wss: https://cloudflareinsights.com https://api.iconify.design"
        : "connect-src 'self' https://cloudflareinsights.com https://api.iconify.design",
    "worker-src 'self'",
    "manifest-src 'self'",
].join('; ')

const API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook('response', (res, event) => {
        const headers = res.headers
        if (!headers.get('X-Content-Type-Options')) headers.set('X-Content-Type-Options', 'nosniff')
        if (!headers.get('X-Frame-Options')) headers.set('X-Frame-Options', 'DENY')
        if (!headers.get('Referrer-Policy'))
            headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
        if (!headers.get('Permissions-Policy'))
            headers.set(
                'Permissions-Policy',
                'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
            )
        if (!import.meta.dev && !headers.get('Strict-Transport-Security'))
            headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')

        if (!headers.get('Content-Security-Policy')) {
            const url = getRequestURL(event as H3Event)
            const normalized = stripLocalePrefix(url.pathname.toLowerCase())
            const contentType = headers.get('content-type')?.toLowerCase() ?? ''
            if (normalized === '/api' || normalized.startsWith('/api/')) {
                if (!normalized.startsWith('/api/_local/files/'))
                    headers.set('Content-Security-Policy', API_CSP)
            } else if (contentType.includes('text/html')) {
                headers.set('Content-Security-Policy', HTML_CSP)
            }
        }
    })
})
