import { and, asc, desc, eq, isNull, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { setups, setupTags, users } from '~~/database/schema'

const query = z.object({
    q: z.string().optional(),
    orderBy: z.enum(['name', 'count']).optional().default('count'),
    sort: z.enum(['asc', 'desc']).optional().default('desc'),
    limit: z.coerce
        .number()
        .min(1)
        .max(API_LIMIT_MAX)
        .optional()
        .default(SETUP_TAGS_API_DEFAULT_LIMIT),
})

export default promiseEventHandler(async ({ event, db }) => {
    const { q, orderBy, sort, limit } = await validateQuery(query)
    const data = await db
        .select({ tag: setupTags.tag, count: sql<number>`CAST(COUNT(*) AS INTEGER)` })
        .from(setupTags)
        .innerJoin(setups, eq(setupTags.setupId, setups.id))
        .innerJoin(users, eq(setups.userId, users.id))
        .where(
            and(
                eq(setups.public, true),
                isNull(setups.hidAt),
                or(eq(users.banned, false), isNull(users.banned)),
                q ? searchText(setupTags.tag, q) : undefined,
            ),
        )
        .groupBy(setupTags.tag)
        .limit(limit)
        .orderBy(
            (sort === 'asc' ? asc : desc)(
                orderBy === 'name' ? setupTags.tag : sql<number>`count(*)`,
            ),
        )
    applyPublicEdgeCache(event, [EDGE_CACHE_TAGS.setups])
    return data
})
