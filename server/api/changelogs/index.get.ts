import { createMarkdownParser } from 'comark'
import breaks from 'comark/plugins/breaks'
import { sql } from 'drizzle-orm'
import { EmptyFilter } from 'drizzle-orm/relations'
import { z } from 'zod'
import { locales } from '~~/database/schema'

const query = z.object({
    q: z.string().max(100).optional(),
    sort: z.enum(['asc', 'desc']).optional().default('desc'),
    userId: z.string().nullable().optional(),
    page: z.coerce.number().int().min(1).max(1000).optional().default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(API_LIMIT_MAX)
        .optional()
        .default(CHANGELOGS_API_DEFAULT_LIMIT),
    lang: z.enum(locales).optional().default('ja'),
})
const parse = createMarkdownParser({ plugins: [breaks()] })

export default promiseEventHandler(async ({ event, db }) => {
    const { q, sort, userId, page, limit, lang } = await validateQuery(query)
    const offset = (page - 1) * limit
    const data = await db.query.changelogs.findMany({
        extras: { count: sql<number>`CAST(COUNT(*) OVER() AS INTEGER)` },
        limit,
        offset,
        orderBy: { createdAt: sort },
        where: {
            RAW: (t) => (q ? searchText(t.title, q) : EmptyFilter),
            authors: userId ? { userId: { eq: userId } } : EmptyFilter,
        },
        columns: { slug: true, createdAt: true, updatedAt: true, title: true, markdown: true },
        with: {
            i18n: { columns: { locale: true, title: true, markdown: true, aiGenerated: true } },
            authors: {
                with: {
                    user: {
                        columns: { id: true, username: true, name: true, image: true },
                        with: { badges: { columns: { badge: true, createdAt: true } } },
                    },
                },
            },
        },
    })
    applyPublicEdgeCache(event, [EDGE_CACHE_TAGS.changelogs])
    return {
        data: await Promise.all(
            data.map(async (c) => {
                const i18nData = c.i18n.find((i) => i.locale === lang)
                return {
                    slug: c.slug,
                    createdAt: c.createdAt,
                    updatedAt: c.updatedAt,
                    title: i18nData?.title || c.title,
                    authors: c.authors.map((a) => a.user),
                    aiGenerated: i18nData?.aiGenerated || false,
                    fallbacked: lang !== 'ja' && !i18nData,
                    tree: await parse(i18nData?.markdown || c.markdown),
                }
            }),
        ),
        pagination: createPagination(data[0]?.count || 0, page, limit, offset),
    }
})
