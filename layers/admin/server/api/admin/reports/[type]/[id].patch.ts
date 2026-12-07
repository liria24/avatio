import { itemReports, setupReports, userReports } from '@@/database/schema'
import { eq } from 'drizzle-orm'
import { z } from 'zod'

const reportTables = { item: itemReports, setup: setupReports, user: userReports } as const
const params = z.object({ type: z.enum(['item', 'setup', 'user']), id: z.coerce.number().int() })
const body = z.object({ isResolved: z.boolean().optional() })

export default adminEventHandler(async ({ db }) => {
    const { type, id } = await validateParams(params)
    const { isResolved } = await validateBody(body)
    const table = reportTables[type]
    await db.update(table).set({ isResolved }).where(eq(table.id, id))
    return null
})
