import { z } from 'zod'

const body = z.object({
    name: z.string(),
    email: z.email(),
    password: z.string().min(8),
    role: z.enum(['user', 'admin']),
})

export default adminEventHandler(async ({ event, session, db }) => {
    const parsed = await validateBody(body)
    const created = await serverAuth(event).api.createUser({
        headers: event.headers,
        body: parsed,
    })
    await createAuditLog(db, {
        userId: session.user.id,
        action: 'user_create',
        targetType: 'user',
        targetId: created?.user?.id ?? null,
        details: JSON.stringify({ email: parsed.email, role: parsed.role }),
    })
    return created
})
