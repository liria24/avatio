export default defineTask({
    meta: {
        name: 'job:sync-discord-admins',
        description: 'Sync linked admin Discord IDs with Liria Bot',
    },
    async run({ payload }) {
        const actorUserId = typeof payload?.actorUserId === 'string' ? payload.actorUserId : null
        const result = await syncDiscordAdmins()
        if (actorUserId) {
            await createAuditLog(useDB(), {
                userId: actorUserId,
                action: 'discord_admin_sync',
                targetType: 'system',
                details: JSON.stringify(result),
            })
        }
        return { result }
    },
})
