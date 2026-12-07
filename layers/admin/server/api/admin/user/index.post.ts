import { z } from 'zod'

const body = z.object({
    name: z.string(),
    email: z.email(),
    password: z.string().min(8),
    role: z.enum(['user', 'admin']),
})

export default adminEventHandler(async ({ event }) =>
    serverAuth(event).api.createUser({ headers: event.headers, body: await validateBody(body) }),
)
