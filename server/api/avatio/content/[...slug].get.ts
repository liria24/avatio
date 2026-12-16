import { z } from 'zod'

import { contentConfig } from '#avatio/content-config'

const log = logger('authoredContent')
const paramsSchema = z.object({ slug: z.string().regex(/^[a-z0-9]+(?:[/-][a-z0-9]+)*$/i) })
const querySchema = z.object({
    locale: z
        .string()
        .refine((v) => contentConfig.locales.includes(v))
        .default(contentConfig.fallbackLocale),
})

export default promiseEventHandler(async ({ event }) => {
    const [{ slug }, { locale }] = await Promise.all([
        validateParams(paramsSchema),
        validateQuery(querySchema),
    ])
    let page
    try {
        page = await (await getContentService(event)).getPage(slug, locale)
    } catch (error) {
        log.error('Content page lookup failed', {
            slug,
            locale,
            error: String(error),
            cause: error instanceof Error ? String(error.cause) : undefined,
        })
        throw createError({ statusCode: 503, message: 'Content is temporarily unavailable.' })
    }
    if (!page) throw createError({ statusCode: 404, message: 'Page not found.' })
    applyPublicEdgeCache(event, [EDGE_CACHE_TAGS.content])
    return page
})
