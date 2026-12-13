import { setupDrafts } from '@@/database/schema'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

const paramsSchema = z.object({ id: z.uuid() })
const querySchema = z.object({
    expectedRevision: z.coerce.number().int().min(1).optional(),
})

export default authedSessionEventHandler(
    async ({ session, db }) => {
        const [{ id }, { expectedRevision }] = await Promise.all([
            validateParams(paramsSchema),
            validateQuery(querySchema),
        ])
        await enforceRateLimit({ binding: 'RATE_LIMIT_DRAFT', key: `drafts:${session.user.id}` })

        const [deleted] = await db
            .delete(setupDrafts)
            .where(
                and(
                    eq(setupDrafts.id, id),
                    eq(setupDrafts.userId, session.user.id),
                    expectedRevision === undefined
                        ? undefined
                        : eq(setupDrafts.revision, expectedRevision),
                ),
            )
            .returning({ id: setupDrafts.id })
        if (!deleted) {
            if (expectedRevision !== undefined) {
                const existing = await db.query.setupDrafts.findFirst({
                    where: { id: { eq: id }, userId: { eq: session.user.id } },
                    columns: { id: true, revision: true },
                })
                if (existing)
                    throw createError({
                        statusCode: 409,
                        statusMessage: 'Conflict',
                        message: 'Draft revision conflict.',
                        data: {
                            code: 'DRAFT_REVISION_CONFLICT',
                            currentRevision: existing.revision,
                        },
                    })
            }
            throw serverError.notFound()
        }
        return { success: true }
    },
    { rejectBannedUser: true },
)
