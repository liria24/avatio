import type { CacheInvalidationInput, CacheInvalidator } from '@avatio/core'
import { eq, or } from 'drizzle-orm'
import type { H3Event } from 'nitro/h3'
import { setupCoauthors, setups } from '~~/database/schema'

const log = logger('edgeCache')
export const EDGE_CACHE_TAGS = {
    changelogs: 'changelogs',
    content: 'content',
    items: 'items',
    popularAvatars: 'popular-avatars',
    setups: 'setups',
    users: 'users',
} as const

export const EDGE_CACHE_CONTROL =
    'public, max-age=900, stale-while-revalidate=3600, stale-if-error=3600'
export const NO_STORE_CACHE_CONTROL = 'private, no-store'
const normalizeTags = (tags: Iterable<string>) =>
    [...new Set(tags)].filter((t) => t.length > 0 && t.length <= 1024 && /^[\x21-\x7e]+$/.test(t))

export const getSetupCacheTag = (id: Setup['id']) => `setup:${id}`
export const getCatalogItemCacheTag = (id: string) => `item:${id}`

export const getPublicDocumentCacheTags = (pathname: string) => {
    const path = pathname.replace(/^\/(?:en|ja)(?=\/|$)/, '') || '/'
    if (path === '/') return [EDGE_CACHE_TAGS.changelogs, EDGE_CACHE_TAGS.setups]
    if (path === '/search') return [EDGE_CACHE_TAGS.popularAvatars, EDGE_CACHE_TAGS.setups]
    if (path === '/changelogs') return [EDGE_CACHE_TAGS.changelogs]
    if (path === '/faq' || path === '/terms' || path === '/privacy-policy')
        return [EDGE_CACHE_TAGS.content]
    if (/^\/@[^/]+$/.test(path)) return [EDGE_CACHE_TAGS.setups, EDGE_CACHE_TAGS.users]
    const setupId = getSetupIdFromPath(pathname)
    if (setupId) return [getSetupCacheTag(setupId)]
}

export const getPublicEdgeCacheHeaders = (tags: Iterable<string>, varyCookie = false) => {
    const normalized = normalizeTags(tags)
    return {
        'Cache-Control': 'public, max-age=60',
        'Cloudflare-CDN-Cache-Control': EDGE_CACHE_CONTROL,
        ...(normalized.length && { 'Cache-Tag': normalized.join(',') }),
        ...(varyCookie && { Vary: 'Cookie' }),
    }
}

export const getDocumentCacheHeaders = (
    pathname: string,
    statusCode: number,
    cookieHeader?: string | null,
    authorizationHeader?: string | null,
    setCookieHeader?: string | null,
) => {
    const tags = getPublicDocumentCacheTags(pathname)
    return statusCode !== 200 ||
        !tags ||
        hasBetterAuthSessionCookie(cookieHeader) ||
        Boolean(authorizationHeader?.trim()) ||
        Boolean(setCookieHeader?.trim())
        ? { 'Cache-Control': NO_STORE_CACHE_CONTROL }
        : getPublicEdgeCacheHeaders(tags, true)
}

export const applyPublicEdgeCache = (event: H3Event, tags: Iterable<string>, varyCookie = false) =>
    setResponseHeaders(event, getPublicEdgeCacheHeaders(tags, varyCookie))
export const applyNoStoreCache = (event: H3Event) =>
    setResponseHeader(event, 'Cache-Control', NO_STORE_CACHE_CONTROL)

const retryInvalidation = async (
    invalidator: CacheInvalidator,
    input: CacheInvalidationInput,
    operation: string,
) => {
    for (let attempt = 1; attempt <= 2; attempt++)
        try {
            await invalidator.invalidate(input)
            return
        } catch (error) {
            log.error(`Retry ${attempt} failed for ${operation}:`, error)
        }
}

export const invalidateCacheResources = async (
    event: H3Event,
    input: CacheInvalidationInput,
    operation: string,
) => {
    const invalidator = getCacheInvalidator(event)
    try {
        await invalidator.invalidate(input)
    } catch (error) {
        log.error(`Failed to invalidate cache for ${operation}:`, error)
        runAfterResponse(retryInvalidation(invalidator, input, operation))
    }
}

export const getUserContentCacheResources = async (
    db: ReturnType<typeof useDB>,
    userId: string,
): Promise<CacheInvalidationInput> => {
    const relatedSetups = await db
        .select({ id: setups.id })
        .from(setups)
        .leftJoin(setupCoauthors, eq(setupCoauthors.setupId, setups.id))
        .where(or(eq(setups.userId, userId), eq(setupCoauthors.userId, userId)))
    return {
        users: [userId],
        setups: relatedSetups.map((s) => s.id),
        collections: [EDGE_CACHE_TAGS.changelogs, EDGE_CACHE_TAGS.setups, EDGE_CACHE_TAGS.users],
    }
}

export const invalidateUserContentCache = async (
    event: H3Event,
    db: ReturnType<typeof useDB>,
    userId: string,
    operation: string,
    options?: { includePopularAvatars?: boolean },
) => {
    const resources = await getUserContentCacheResources(db, userId)
    if (options?.includePopularAvatars)
        resources.collections = [...(resources.collections ?? []), EDGE_CACHE_TAGS.popularAvatars]
    await invalidateCacheResources(event, resources, operation)
}
