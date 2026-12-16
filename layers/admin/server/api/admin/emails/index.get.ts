import { z } from 'zod'

const query = z.object({
    archived: z.stringbool().optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
    page: z.coerce.number().int().min(1).max(1000).optional().default(1),
})

export default adminEventHandler(async ({ db }) => {
    const { archived, limit, page } = await validateQuery(query)
    return db.query.emails.findMany({
        limit,
        offset: (page - 1) * limit,
        where: { isArchived: { eq: archived ?? false } },
        orderBy: { receivedAt: 'desc' },
        columns: { textBody: false, htmlBody: false, attachments: false },
    })
})
