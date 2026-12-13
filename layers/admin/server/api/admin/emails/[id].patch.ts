import { emails } from '@@/database/schema'
import { eq } from 'drizzle-orm'
import { z } from 'zod'

const params = z.object({ id: z.coerce.number() })
const body = z
    .object({ isRead: z.boolean(), isArchived: z.boolean() })
    .partial()
    .refine((d) => Object.values(d).some((v) => v !== undefined), {
        message: 'At least one field must be provided',
    })

export default adminEventHandler(async ({ db, session }) => {
    const [{ id }, { isRead, isArchived }] = await Promise.all([
        validateParams(params),
        validateBody(body),
    ])
    const [data] = await db
        .update(emails)
        .set({ isRead, isArchived })
        .where(eq(emails.id, id))
        .returning({ id: emails.id, isRead: emails.isRead, isArchived: emails.isArchived })
    if (!data) throw serverError.notFound()
    await createAuditLog(db, {
        userId: session.user.id,
        action: 'email_update',
        targetType: 'email',
        targetId: String(id),
        details: JSON.stringify({ isRead, isArchived }),
    })
    return data
})
