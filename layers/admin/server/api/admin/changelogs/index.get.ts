import { EmptyFilter } from 'drizzle-orm/relations'
import { z } from 'zod'
import { locales } from '~~/database/schema'

const query = z.object({
    q: z.string().optional(),
    sort: z.enum(['asc', 'desc']).optional().default('desc'),
    userId: z.string().nullable().optional(),
    limit: z.coerce.number().min(1).max(API_LIMIT_MAX).optional(),
    lang: z.enum(locales).optional().default('ja'),
    content: z.stringbool().optional().default(false),
})

export default adminEventHandler(async ({ db }) => {
    const { q, sort, userId, limit, lang, content } = await validateQuery(query)
    const data = await db.query.changelogs.findMany({
        limit,
        orderBy: { createdAt: sort },
        where: {
            RAW: (table) => (q ? searchText(table.title, q) : EmptyFilter),
            authors: userId ? { userId: { eq: userId } } : EmptyFilter,
        },
        columns: {
            slug: true,
            createdAt: true,
            updatedAt: true,
            title: true,
            markdown: content ? true : undefined,
        },
        with: {
            i18n: {
                columns: {
                    locale: true,
                    title: true,
                    markdown: content ? true : undefined,
                    aiGenerated: true,
                },
            },
            authors: {
                with: {
                    user: {
                        columns: {
                            id: true,
                            username: true,
                            createdAt: true,
                            name: true,
                            image: true,
                        },
                    },
                },
            },
        },
    })
    return data.map((c) => {
        const t = c.i18n.find((i) => i.locale === lang)
        return {
            slug: c.slug,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            title: t?.title || c.title,
            // @ts-expect-error - markdown is optional based on the query, included when requested
            markdown: t?.markdown || c.markdown,
            authors: c.authors.map((a) => a.user),
            aiGenerated: t?.aiGenerated || false,
        }
    })
})
