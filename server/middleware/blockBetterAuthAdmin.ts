import { createError, defineEventHandler, getRequestURL } from 'nitro/h3'

const stripLocalePrefix = (path: string) => {
    for (const locale of prefixedI18nLocales) {
        const prefix = `/${locale.toLowerCase()}`
        if (path === prefix) return '/'
        if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length) || '/'
    }
    return path
}

export default defineEventHandler((event) => {
    let rawPath = getRequestURL(event).pathname
    try {
        rawPath = decodeURIComponent(rawPath)
    } catch {}
    const pathname = rawPath.replace(/\/+/g, '/').toLowerCase().replace(/\/+$/, '') || '/'
    const normalized = stripLocalePrefix(pathname)
    if (normalized === '/api/auth/admin' || normalized.startsWith('/api/auth/admin/'))
        throw createError({ statusCode: 404, statusMessage: 'Not Found' })
})
