import { or } from 'drizzle-orm'
import { EmptyFilter } from 'drizzle-orm/relations'
import { z } from 'zod'

const query = z.object({
    q: z.string().trim().min(1).optional(),
    limit: z.coerce.number().min(1).max(50).optional().default(24),
})

export default promiseEventHandler<User[]>(async ({ event, db }) => {
    const { q, limit } = await validateQuery(query)
    const data = await db.query.users.findMany({
        limit,
        orderBy: { createdAt: 'desc' },
        where: {
            banned: { OR: [{ eq: false }, { isNull: true }] },
            setups: { public: { eq: true }, hidAt: { isNull: true } },
            RAW: (t) => (q ? or(searchText(t.username, q), searchText(t.name, q))! : EmptyFilter),
        },
        columns: { id: true, username: true, name: true, image: true },
        with: { badges: { columns: { badge: true, createdAt: true } } },
    })
    applyPublicEdgeCache(event, [EDGE_CACHE_TAGS.users])
    return data
})
