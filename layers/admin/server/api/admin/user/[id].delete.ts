import { z } from 'zod'

const params = z.object({ id: z.string() })

export default adminEventHandler(async ({ event }) => {
    const { id: userId } = await validateParams(params)
    return serverAuth(event).api.removeUser({ headers: event.headers, body: { userId } })
})
