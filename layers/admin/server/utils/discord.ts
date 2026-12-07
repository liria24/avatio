export const sendAdminDiscordMessage = async (message: { content?: string; embeds?: object[] }) => {
    if (import.meta.dev || !getRuntimeStageConfig().features.discord) return
    const endpoint = getRuntimeEnvString('LIRIA_DISCORD_ENDPOINT')?.replace(/\/+$/, '')
    const token = getRuntimeEnvString('LIRIA_DISCORD_ACCESS_TOKEN')
    if (!endpoint || !token) return
    const response = await fetch(`${endpoint}/admin/message`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(message),
    })
    if (!response.ok) throw new Error(`Discord webhook failed with status ${response.status}`)
}
