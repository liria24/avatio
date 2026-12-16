import { userSettings } from '~~/database/schema'

export default authedSessionEventHandler(
    async ({ session, db }) => {
        const body = await validateBody(userSettingsUpdateSchema)
        await db
            .insert(userSettings)
            .values({ ...body, userId: session.user.id })
            .onConflictDoUpdate({ target: [userSettings.userId], set: body })
        return { success: true }
    },
    { rejectBannedUser: true },
)
