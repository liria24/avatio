import { z } from 'zod'

const params = z.object({ id: z.string() })

export default adminEventHandler(async ({ event, session, db }) => {
    const { id: userId } = await validateParams(params)
    if (userId === session.user.id)
        throw serverError.badRequest({ responseMessage: 'Cannot delete yourself via admin API.' })
    const target = await db.query.users.findFirst({
        where: { id: { eq: userId } },
        columns: { id: true, role: true, banned: true },
    })
    if (!target) throw serverError.notFound()
    if (
        target.role === 'admin' &&
        !target.banned &&
        (await countRemainingActiveAdmins(db, userId)) === 0
    )
        throw serverError.badRequest({ responseMessage: 'Cannot delete the last active admin.' })
    const result = await serverAuth(event).api.removeUser({
        headers: event.headers,
        body: { userId },
    })
    await createAuditLog(db, {
        userId: session.user.id,
        action: 'user_delete',
        targetType: 'user',
        targetId: userId,
    })
    if (target.role === 'admin') await syncDiscordAdminsSafe({ db, event })
    return result
})
