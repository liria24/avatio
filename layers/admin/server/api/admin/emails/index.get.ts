import { z } from 'zod'

const query = z.object({
    archived: z.stringbool().optional(),
    limit: z.coerce.number().min(1).max(API_LIMIT_MAX).optional().default(API_LIMIT_MAX),
})

export default adminEventHandler(async ({ db }) => {
    const { archived, limit } = await validateQuery(query)
    return db.query.emails.findMany({
        limit,
        where: { isArchived: { eq: archived ?? false } },
        orderBy: { receivedAt: 'desc' },
        columns: { textBody: false, htmlBody: false },
    })
})
