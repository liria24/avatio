import { feedbacks } from '@@/database/schema'
import { eq } from 'drizzle-orm'
import { z } from 'zod'

const params = z.object({ id: z.coerce.number() })
const body = z
    .object({ isClosed: z.union([z.boolean(), z.stringbool()]) })
    .partial()
    .refine((d) => Object.values(d).some((v) => v !== undefined), {
        message: 'At least one field must be provided',
    })

export default adminEventHandler<Feedback>(async ({ db }) => {
    const [{ id }, { isClosed }] = await Promise.all([validateParams(params), validateBody(body)])
    const [data] = await db
        .update(feedbacks)
        .set({ isClosed })
        .where(eq(feedbacks.id, id))
        .returning()
    if (!data) throw serverError.notFound()
    return data
})
