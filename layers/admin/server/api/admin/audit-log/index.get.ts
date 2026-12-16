import { sql } from 'drizzle-orm'
import { EmptyFilter } from 'drizzle-orm/relations'
import { z } from 'zod'

const query = z.object({
    q: z.string().optional(),
    sort: z.enum(['asc', 'desc']).optional().default('desc'),
    userId: z.string().nullable().optional(),
    action: auditActionTypeSchema.optional(),
    targetType: auditTargetTypeSchema.optional(),
    targetId: z.string().optional(),
    page: z.coerce.number().min(1).optional().default(1),
    limit: z.coerce
        .number()
        .min(1)
        .max(API_LIMIT_MAX)
        .optional()
        .default(ADMIN_AUDIT_LOG_API_DEFAULT_LIMIT),
})

export default adminEventHandler<PaginationResponse<AuditLog[]>>(async ({ db }) => {
    const { q, sort, userId, action, targetType, targetId, page, limit } =
        await validateQuery(query)
    const offset = (page - 1) * limit
    const eqOrEmpty = <T>(v: T | null | undefined) => (v ? { eq: v } : EmptyFilter)

    const data = await db.query.auditLogs.findMany({
        extras: { count: sql<number>`CAST(COUNT(*) OVER() AS INTEGER)` },
        limit,
        offset,
        orderBy: { createdAt: sort },
        where: {
            RAW: (table) => (q ? searchText(table.details, q) : EmptyFilter),
            userId: eqOrEmpty(userId),
            action: eqOrEmpty(action),
            targetType: eqOrEmpty(targetType),
            targetId: eqOrEmpty(targetId),
        },
        columns: {
            id: true,
            createdAt: true,
            userId: true,
            action: true,
            targetType: true,
            targetId: true,
            details: true,
        },
        with: {
            user: {
                columns: {
                    id: true,
                    username: true,
                    createdAt: true,
                    name: true,
                    image: true,
                    bio: true,
                    links: true,
                },
                with: { badges: { columns: { badge: true, createdAt: true } } },
            },
        },
    })
    return { data, pagination: createPagination(data[0]?.count || 0, page, limit, offset) }
})
