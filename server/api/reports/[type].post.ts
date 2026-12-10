import { itemReports, setupReports, userReports } from '@@/database/schema'
import { z } from 'zod'

const paramsSchema = z.object({ type: z.enum(['item', 'setup', 'user']) })

export default authedSessionEventHandler(
    async ({ event, session, db }) => {
        const { type } = await validateParams(paramsSchema)
        await enforceRateLimit({
            binding: 'RATE_LIMIT_USER_ACTION',
            key: `reports:${session.user.id}`,
        })

        const schema =
            type === 'item'
                ? itemReportsInsertSchema
                : type === 'setup'
                  ? setupReportsInsertSchema
                  : userReportsInsertSchema
        const body = await validateBody(schema, { sanitize: true })
        const idempotency = await claimIdempotencyRequest({
            event,
            db,
            scope: `user:${session.user.id}`,
            route: `/api/reports/${type}`,
            body,
        })
        if (idempotency.replay) return idempotency.response

        const base = { reporterId: session.user.id, idempotencyRequestId: idempotency.id }
        const insert =
            type === 'item'
                ? (() => {
                      const { itemId, ...rest } = body as z.infer<typeof itemReportsInsertSchema>
                      return db
                          .insert(itemReports)
                          .values({ ...base, catalogItemId: itemId, ...rest })
                  })()
                : type === 'setup'
                  ? db
                        .insert(setupReports)
                        .values({ ...base, ...(body as z.infer<typeof setupReportsInsertSchema>) })
                  : db
                        .insert(userReports)
                        .values({ ...base, ...(body as z.infer<typeof userReportsInsertSchema>) })

        await executeAppBatch(db, [insert, completeIdempotencyRequest(db, idempotency, null)])
        return null
    },
    { rejectBannedUser: true },
)
