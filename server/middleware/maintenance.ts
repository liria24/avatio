import {
    createError,
    defineEventHandler,
    getRequestURL,
    sendRedirect,
    setResponseHeader,
} from 'nitro/h3'

const maintenanceLog = logger('maintenance')
const ignoredPaths = [
    '/_nuxt',
    '/__nuxt',
    '/_fonts',
    '/favicon.ico',
    '/favicon.svg',
    '/ogp.png',
    '/ogp_2.png',
    '/pwa-',
    '/maskable-icon-',
    '/icon_outlined.png',
    '/sw.js',
    '/manifest.webmanifest',
    '/workbox-',
]

const stripLocalePrefix = (path: string) => {
    for (const locale of prefixedI18nLocales) {
        const prefix = `/${locale.toLowerCase()}`
        if (path === prefix) return '/'
        if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length) || '/'
    }
    return path
}

const isMaintenanceBypassPath = (rawPath: string) => {
    if (ignoredPaths.some((p) => rawPath.startsWith(p))) return true
    const normalized = stripLocalePrefix(rawPath.toLowerCase())
    return (
        normalized === '/login' ||
        normalized === '/admin' ||
        normalized.startsWith('/admin/') ||
        normalized === '/api/auth' ||
        normalized.startsWith('/api/auth/') ||
        normalized === '/api/admin' ||
        normalized.startsWith('/api/admin/')
    )
}

const MAINTENANCE_CACHE_TTL_MS = 5_000
let cachedMaintenance: { value: boolean; expiresAt: number } | undefined
let inFlightMaintenance: Promise<boolean> | undefined

const resolveMaintenanceFlag = async (event: Parameters<typeof getMaintenanceFlag>[0]) => {
    if (import.meta.dev || import.meta.test) return getMaintenanceFlag(event)
    const now = Date.now()
    if (cachedMaintenance && cachedMaintenance.expiresAt > now) return cachedMaintenance.value
    if (!inFlightMaintenance) {
        inFlightMaintenance = getMaintenanceFlag(event)
            .then((value) => {
                cachedMaintenance = { value, expiresAt: Date.now() + MAINTENANCE_CACHE_TTL_MS }
                return value
            })
            .finally(() => {
                inFlightMaintenance = undefined
            })
    }
    return inFlightMaintenance
}

export default defineEventHandler(async (event) => {
    const path = normalizeMaintenancePath(getRequestURL(event).pathname)
    if (isMaintenanceBypassPath(path)) return

    let isMaintenance: boolean
    try {
        isMaintenance = await resolveMaintenanceFlag(event)
    } catch (error) {
        maintenanceLog.error('Failed to resolve maintenance flag:', error)
        isMaintenance = true
    }

    const normalized = stripLocalePrefix(path.toLowerCase())
    if (isMaintenance && (normalized === '/api' || normalized.startsWith('/api/'))) {
        setResponseHeader(event, 'Retry-After', '60')
        throw createError({
            statusCode: 503,
            statusMessage: 'Service Unavailable',
            message: 'The service is temporarily unavailable during maintenance.',
        })
    }
    if (isMaintenance && !isMaintenancePagePath(path))
        return sendRedirect(event, getMaintenancePagePath(path), 307)
    if (!isMaintenance && isMaintenancePagePath(path))
        return sendRedirect(event, getMaintenanceExitPath(path), 307)
})
