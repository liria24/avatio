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

export default adminEventHandler(async ({ db }) => {
    const [{ id }, { isRead, isArchived }] = await Promise.all([
        validateParams(params),
        validateBody(body),
    ])
    const [data] = await db
        .update(emails)
        .set({ isRead, isArchived })
        .where(eq(emails.id, id))
        .returning()
    if (!data) throw serverError.notFound()
    return data
})
