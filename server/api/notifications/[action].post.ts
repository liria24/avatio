import { notifications } from '@@/database/schema'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

const paramsSchema = z.object({ action: z.enum(['read', 'unread']) })
const bodySchema = z.object({ id: z.uuid() })

export default authedSessionEventHandler(
    async ({ session, db }) => {
        const [{ action }, { id }] = await Promise.all([
            validateParams(paramsSchema),
            validateBody(bodySchema),
        ])
        const data = await db.query.notifications.findFirst({
            where: { id: { eq: id } },
            columns: { userId: true },
        })
        if (!data) throw serverError.notFound()
        if (data.userId !== session.user.id) throw serverError.forbidden()

        const [updated] = await db
            .update(notifications)
            .set({ readAt: action === 'read' ? new Date() : null })
            .where(and(eq(notifications.id, id), eq(notifications.userId, session.user.id)))
            .returning({ id: notifications.id })
        if (!updated) throw serverError.notFound()
        return noContent()
    },
    { rejectBannedUser: true },
)
