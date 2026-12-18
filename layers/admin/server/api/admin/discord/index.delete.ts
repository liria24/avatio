import { accounts } from '@@/database/schema'
import { and, eq } from 'drizzle-orm'

export default adminEventHandler(async ({ db, event, session }) => {
    const userAccounts = await db
        .select({
            id: accounts.id,
            providerId: accounts.providerId,
            providerAccountId: accounts.providerAccountId,
        })
        .from(accounts)
        .where(eq(accounts.userId, session.user.id))

    const discordAccounts = userAccounts.filter((account) => account.providerId === 'discord')
    if (!discordAccounts.length) throw serverError.notFound()
    if (userAccounts.length <= discordAccounts.length)
        throw serverError.badRequest({
            responseMessage: 'Cannot unlink your last remaining login account.',
        })

    await db
        .delete(accounts)
        .where(and(eq(accounts.userId, session.user.id), eq(accounts.providerId, 'discord')))

    await createAuditLog(db, {
        userId: session.user.id,
        action: 'discord_unlink',
        targetType: 'user',
        targetId: session.user.id,
        details: JSON.stringify({
            discordUserIds: discordAccounts.map((account) => account.providerAccountId),
        }),
    })

    const sync = await syncDiscordAdminsSafe({ db, event })
    return { unlinked: true, sync }
})
