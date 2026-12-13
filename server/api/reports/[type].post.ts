import { itemReports, setupReports, userReports } from '@@/database/schema'
import { createError } from 'nitro/h3'
import { z } from 'zod'

const paramsSchema = z.object({ type: z.enum(['item', 'setup', 'user']) })

const throwConflict = (message: string) => {
    throw createError({ statusCode: 409, statusMessage: 'Conflict', message })
}

export default authedSessionEventHandler(async ({ event, session, db }) => {
    const { type } = await validateParams(paramsSchema)
    await enforceRateLimit({
        binding: 'RATE_LIMIT_USER_ACTION',
        key: `reports:${session.user.id}`,
        event,
    })

    const schema =
        type === 'item'
            ? itemReportsInsertSchema
            : type === 'setup'
              ? setupReportsInsertSchema
              : userReportsInsertSchema
    const body = await validateBody(schema, { sanitize: true })

    if (type === 'item') {
        const { itemId } = body as z.infer<typeof itemReportsInsertSchema>
        const [item, duplicate] = await Promise.all([
            db.query.catalogItems.findFirst({
                where: { id: { eq: itemId } },
                columns: { id: true },
            }),
            db.query.itemReports.findFirst({
                where: {
                    reporterId: { eq: session.user.id },
                    catalogItemId: { eq: itemId },
                    isResolved: { eq: false },
                },
                columns: { id: true },
            }),
        ])
        if (!item) throw serverError.notFound()
        if (duplicate) throwConflict('You already have an unresolved report for this item.')
    } else if (type === 'setup') {
        const { setupId } = body as z.infer<typeof setupReportsInsertSchema>
        const [setup, duplicate] = await Promise.all([
            db.query.setups.findFirst({
                where: { id: { eq: setupId } },
                columns: { id: true, userId: true, public: true, hidAt: true },
            }),
            db.query.setupReports.findFirst({
                where: {
                    reporterId: { eq: session.user.id },
                    setupId: { eq: setupId },
                    isResolved: { eq: false },
                },
                columns: { id: true },
            }),
        ])
        if (!setup || setup.hidAt || (!setup.public && setup.userId !== session.user.id))
            throw serverError.notFound()
        if (setup.userId === session.user.id)
            throw serverError.badRequest({ responseMessage: 'You cannot report your own setup.' })
        if (duplicate) throwConflict('You already have an unresolved report for this setup.')
    } else {
        const { reporteeId } = body as z.infer<typeof userReportsInsertSchema>
        if (reporteeId === session.user.id)
            throw serverError.badRequest({ responseMessage: 'You cannot report yourself.' })
        const [targetUser, duplicate] = await Promise.all([
            db.query.users.findFirst({
                where: { id: { eq: reporteeId } },
                columns: { id: true },
            }),
            db.query.userReports.findFirst({
                where: {
                    reporterId: { eq: session.user.id },
                    reporteeId: { eq: reporteeId },
                    isResolved: { eq: false },
                },
                columns: { id: true },
            }),
        ])
        if (!targetUser) throw serverError.notFound()
        if (duplicate) throwConflict('You already have an unresolved report for this user.')
    }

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
                  return db.insert(itemReports).values({ ...base, catalogItemId: itemId, ...rest })
              })()
            : type === 'setup'
              ? db
                    .insert(setupReports)
                    .values({ ...base, ...(body as z.infer<typeof setupReportsInsertSchema>) })
              : db
                    .insert(userReports)
                    .values({ ...base, ...(body as z.infer<typeof userReportsInsertSchema>) })

    try {
        await executeAppBatch(db, [insert, completeIdempotencyRequest(db, idempotency, null)])
    } catch (error) {
        await releaseIdempotencyRequest(db, idempotency).catch(() => undefined)
        throw error
    }
    return null
})
