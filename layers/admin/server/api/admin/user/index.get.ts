import { sql } from 'drizzle-orm'
import { EmptyFilter } from 'drizzle-orm/relations'
import { z } from 'zod'

const querySchema = z.object({
    limit: z.coerce.number().min(1).max(API_LIMIT_MAX).optional().default(API_LIMIT_MAX),
    offset: z.coerce.number().min(0).optional(),
    sortBy: z.enum(['createdAt', 'username', 'name']).optional().default('createdAt'),
    sortDirection: z.enum(['asc', 'desc']).optional().default('desc'),
    searchField: z.enum(['name', 'email', 'username']).optional(),
    searchOperator: z.enum(['contains', 'starts_with', 'ends_with']).optional(),
    searchValue: z.string().optional(),
    role: z.enum(['user', 'admin']).optional(),
    banned: z.stringbool().optional(),
})

const countIdRelation = {
    extras: { count: sql<number>`CAST(COUNT(*) OVER() AS INTEGER)` },
    columns: { id: true as const },
}

export default adminEventHandler(async ({ db }) => {
    const q = await validateQuery(querySchema)
    return db.query.users.findMany({
        limit: q.limit,
        offset: q.offset,
        orderBy: { [q.sortBy]: q.sortDirection },
        where: {
            RAW: (t) =>
                q.searchValue
                    ? searchText(t[q.searchField ?? 'name'], q.searchValue, q.searchOperator)
                    : EmptyFilter,
            role:
                q.role === 'user'
                    ? { OR: [{ isNull: true }, { eq: 'user' }] }
                    : q.role === 'admin'
                      ? { eq: 'admin' }
                      : EmptyFilter,
            banned: q.banned
                ? { eq: true }
                : q.banned === false
                  ? { OR: [{ isNull: true }, { eq: false }] }
                  : EmptyFilter,
        },
        with: {
            badges: { columns: { badge: true, createdAt: true } },
            publisherSourceOwnerships: countIdRelation,
            setups: countIdRelation,
        },
    })
})
