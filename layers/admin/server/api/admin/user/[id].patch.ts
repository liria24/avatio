import { z } from 'zod'

const params = z.object({ id: z.string() })
const roleEnum = z.enum(['admin', 'user'])
const boolOpt = z.union([z.boolean(), z.stringbool()]).nullable().optional()
const bodySchema = z.object({
    role: roleEnum.optional(),
    revokeUserSessions: boolOpt,
    ban: boolOpt,
    banReason: z.string().max(500).optional(),
    banExpiresIn: z.number().positive().optional(),
})

export default adminEventHandler(async ({ db, event, session }) => {
    const [{ id: userId }, body] = await Promise.all([
        validateParams(params),
        validateBody(bodySchema),
    ])
    const { headers } = event
    const auth = serverAuth(event).api
    const currentUser = await db.query.users.findFirst({
        where: { id: { eq: userId } },
        columns: { role: true, banned: true, username: true },
    })
    if (!currentUser) throw serverError.notFound()

    if (userId === session.user.id) {
        if (body.revokeUserSessions)
            throw serverError.badRequest({
                responseMessage: 'Cannot revoke your own sessions via admin API.',
            })
        if (body.role !== undefined && body.role !== 'admin')
            throw serverError.badRequest({ responseMessage: 'Cannot demote yourself.' })
        if (body.ban === true)
            throw serverError.badRequest({ responseMessage: 'Cannot ban yourself.' })
    }
    const isCurrentlyActiveAdmin = currentUser.role === 'admin' && !currentUser.banned
    const wouldLoseAdmin = (body.role !== undefined && body.role !== 'admin') || body.ban === true
    if (
        isCurrentlyActiveAdmin &&
        wouldLoseAdmin &&
        (await countRemainingActiveAdmins(db, userId)) === 0
    )
        throw serverError.badRequest({
            responseMessage: 'Cannot demote or ban the last active admin.',
        })

    const notify = async (
        type: 'user_role_changed' | 'user_banned' | 'user_unbanned',
        key: string,
        payload: { content?: string; banExpiresIn?: number } = {},
    ) => {
        const rev =
            (
                await db.query.users.findFirst({
                    where: { id: { eq: userId } },
                    columns: { updatedAt: true },
                })
            )?.updatedAt.getTime() ?? 0
        await createNotification(event, {
            userId,
            type,
            idempotencyKey: `admin:${userId}:${key}:${rev}`,
            payload,
            actionUrl: `/@${currentUser.username}`,
        })
    }

    const roleChanged = body.role != null && currentUser.role !== body.role
    const effectiveRole = body.role ?? currentUser.role
    const banChanged =
        (body.ban === true && !currentUser.banned) ||
        (body.ban === false && Boolean(currentUser.banned))
    const shouldSyncDiscordAdmins = roleChanged || (banChanged && effectiveRole === 'admin')

    if (body.revokeUserSessions) {
        await auth.revokeUserSessions({ headers, body: { userId } })
        await createAuditLog(db, {
            userId: session.user.id,
            action: 'user_sessions_revoke',
            targetType: 'user',
            targetId: userId,
        })
    }
    if (roleChanged && body.role) {
        await auth.setRole({ headers, body: { userId, role: body.role } })
        await createAuditLog(db, {
            userId: session.user.id,
            action: 'user_role_change',
            targetType: 'user',
            targetId: userId,
            details: JSON.stringify({ from: currentUser.role, to: body.role }),
        })
        await notify('user_role_changed', `role:${body.role}`, { content: body.role })
    }
    if (body.ban != null) {
        if (body.ban && !currentUser.banned) {
            await auth.banUser({
                headers,
                body: { userId, banReason: body.banReason, banExpiresIn: body.banExpiresIn },
            })
            await createAuditLog(db, {
                userId: session.user.id,
                action: 'user_ban',
                targetType: 'user',
                targetId: userId,
                details: JSON.stringify({
                    banReason: body.banReason ?? null,
                    banExpiresIn: body.banExpiresIn ?? null,
                }),
            })
            await notify('user_banned', 'banned', {
                content: body.banReason || undefined,
                banExpiresIn: body.banExpiresIn,
            })
        } else if (!body.ban && currentUser.banned) {
            await auth.unbanUser({ headers, body: { userId } })
            await createAuditLog(db, {
                userId: session.user.id,
                action: 'user_unban',
                targetType: 'user',
                targetId: userId,
            })
            await notify('user_unbanned', 'unbanned')
        }
    }
    if (shouldSyncDiscordAdmins) await syncDiscordAdminsSafe({ db, event })
    return noContent()
})
