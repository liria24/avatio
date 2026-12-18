export default adminEventHandler(async ({ db, event, session }) => {
    const [linked, syncedAdmins, state] = await Promise.all([
        db.query.accounts.findFirst({
            where: {
                userId: { eq: session.user.id },
                providerId: { eq: 'discord' },
            },
            columns: {
                id: true,
                providerAccountId: true,
                createdAt: true,
            },
        }),
        listActiveDiscordAdmins(db),
        db.query.integrationSyncStates.findFirst({
            where: { key: { eq: LIRIA_DISCORD_ADMINS_SYNC_KEY } },
            columns: { revision: true, updatedAt: true },
        }),
    ])

    return {
        oauthEnabled: isDiscordOAuthConfigured(event),
        notificationsEnabled: isDiscordNotificationsEnabled(event),
        linkedAccount: linked
            ? {
                  id: linked.id,
                  discordUserId: linked.providerAccountId,
                  createdAt: linked.createdAt.toISOString(),
              }
            : null,
        syncedAdmins,
        syncState: {
            revision: state?.revision ?? 0,
            updatedAt: state?.updatedAt.toISOString() ?? null,
        },
    }
})
