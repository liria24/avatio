import { users } from '@@/database/schema'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

const params = z.object({ username: z.string() })
const body = usersUpdateSchema.pick({
    username: true,
    name: true,
    image: true,
    bio: true,
    links: true,
})
const log = logger('/api/users/[username]:PUT')

export default authedSessionEventHandler(async ({ event, session, db }) => {
    await enforceRateLimit({
        binding: 'RATE_LIMIT_USER_ACTION',
        key: `user-update:${session.user.id}`,
        event,
    })

    const [{ username: oldUsername }, { username, name, image, bio, links }] = await Promise.all([
        validateParams(params),
        validateBody(body),
    ])
    const lookup = oldUsername.toLowerCase()
    const data = await db.query.users.findFirst({
        where: {
            OR: [{ username: { eq: oldUsername } }, { username: { eq: lookup } }],
            banned: { OR: [{ eq: false }, { isNull: true }] },
        },
        columns: { id: true, username: true, image: true },
    })
    if (!data) throw serverError.notFound()
    if (data.id !== session.user.id && session.user.role !== 'admin') throw serverError.forbidden()

    const nextUsername = username?.toLowerCase()
    if (nextUsername && nextUsername !== data.username.toLowerCase()) {
        const availability = await serverAuth(event).api.isUsernameAvailable({
            body: { username: nextUsername },
        })
        if (!availability?.available)
            throw serverError.badRequest({ responseMessage: 'Username is already taken.' })
    }

    if (image !== undefined && image !== null && image !== data.image) {
        if (!(await isOwnedAvatarUrl(image, data.id)))
            throw serverError.badRequest({ responseMessage: 'Invalid avatar image URL.' })
    }

    const [updated] = await db
        .update(users)
        .set({
            updatedAt: new Date(),
            ...(nextUsername !== undefined && {
                username: nextUsername,
                displayUsername: username,
            }),
            ...(name !== undefined && { name }),
            ...(image !== undefined && { image }),
            ...(bio !== undefined && { bio }),
            ...(links !== undefined && { links }),
        })
        .where(
            session.user.role === 'admin'
                ? eq(users.id, data.id)
                : and(eq(users.id, data.id), eq(users.id, session.user.id)),
        )
        .returning({ id: users.id })
    if (!updated) throw serverError.notFound()

    log.success(`User ${nextUsername ?? data.username} updated successfully`)
    await invalidateUserContentCache(event, db, data.id, 'user profile update')
    return null
})
