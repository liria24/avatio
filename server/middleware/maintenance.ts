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

const MAINTENANCE_CACHE_TTL_MS = 5_000
let cachedMaintenance: { value: boolean; expiresAt: number } | undefined

const resolveMaintenanceFlag = async (event: Parameters<typeof getMaintenanceFlag>[0]) => {
    if (import.meta.dev || import.meta.test) return getMaintenanceFlag(event)
    const now = Date.now()
    if (cachedMaintenance && cachedMaintenance.expiresAt > now) return cachedMaintenance.value
    const value = await getMaintenanceFlag(event)
    cachedMaintenance = { value, expiresAt: now + MAINTENANCE_CACHE_TTL_MS }
    return value
}

export default defineEventHandler(async (event) => {
    const path = normalizeMaintenancePath(getRequestURL(event).pathname)
    if (path === '/api/admin/config' || ignoredPaths.some((p) => path.startsWith(p))) return

    let isMaintenance: boolean
    try {
        isMaintenance = await resolveMaintenanceFlag(event)
    } catch (error) {
        maintenanceLog.error('Failed to resolve maintenance flag:', error)
        return
    }

    if (isMaintenance && path.startsWith('/api')) {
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
