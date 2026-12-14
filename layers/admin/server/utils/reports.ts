import { sql } from 'drizzle-orm'
import { EmptyFilter } from 'drizzle-orm/relations'
import { z } from 'zod'

const adminReportQuerySchema = z.object({
    sort: z.enum(['asc', 'desc']).optional().default('desc'),
    reporterId: z.string().nullable().optional(),
    page: z.coerce.number().min(1).optional().default(1),
    limit: z.coerce
        .number()
        .min(1)
        .max(API_LIMIT_MAX)
        .optional()
        .default(ADMIN_REPORTS_API_DEFAULT_LIMIT),
    status: z.enum(['open', 'closed', 'all']).optional().default('all'),
})

export const getAdminReportResolvedFilter = (status: 'open' | 'closed' | 'all') =>
    status === 'open'
        ? ({ eq: 'open' } as const)
        : status === 'closed'
          ? ({ eq: 'resolved' } as const)
          : EmptyFilter

export const adminReportUserColumns = {
    id: true,
    username: true,
    name: true,
    image: true,
} as const

export const adminReportFlagColumns = {
    id: true,
    revision: true,
    createdAt: true,
    spam: true,
    hate: true,
    infringe: true,
    badImage: true,
    other: true,
    comment: true,
    state: true,
} as const

export async function queryAdminReports<TRow extends { count: number }, TOut = TRow>(
    load: (params: {
        extras: { count: ReturnType<typeof sql<number>> }
        where: {
            reporterId: { eq: string } | typeof EmptyFilter
            state: ReturnType<typeof getAdminReportResolvedFilter>
        }
        limit: number
        offset: number
        orderBy: { createdAt: 'asc' | 'desc' }
    }) => Promise<TRow[]>,
    map?: (rows: TRow[]) => Promise<TOut[]> | TOut[],
) {
    const { sort, reporterId, page, limit, status } = await validateQuery(adminReportQuerySchema)
    const offset = (page - 1) * limit
    const rows = await load({
        extras: { count: sql<number>`CAST(COUNT(*) OVER() AS INTEGER)` },
        where: {
            reporterId: reporterId ? { eq: reporterId } : EmptyFilter,
            state: getAdminReportResolvedFilter(status),
        },
        limit,
        offset,
        orderBy: { createdAt: sort },
    })
    return {
        data: map ? await map(rows) : (rows as unknown as TOut[]),
        pagination: createPagination(rows[0]?.count || 0, page, limit, offset),
    }
}
