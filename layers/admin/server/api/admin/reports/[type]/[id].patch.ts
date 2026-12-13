import { itemReports, setupReports, userReports } from '@@/database/schema'
import { eq } from 'drizzle-orm'
import { z } from 'zod'

const reportTables = { item: itemReports, setup: setupReports, user: userReports } as const
const params = z.object({ type: z.enum(['item', 'setup', 'user']), id: z.coerce.number().int() })
const body = z.object({ isResolved: z.boolean().optional() })

export default adminEventHandler(async ({ db, session }) => {
    const { type, id } = await validateParams(params)
    const { isResolved } = await validateBody(body)
    const table = reportTables[type]
    const [updated] = await db
        .update(table)
        .set({ isResolved })
        .where(eq(table.id, id))
        .returning({ id: table.id })
    if (!updated) throw serverError.notFound()
    await createAuditLog(db, {
        userId: session.user.id,
        action: 'report_resolve',
        targetType: 'report',
        targetId: `${type}:${id}`,
        details: JSON.stringify({ isResolved }),
    })
    return null
})
