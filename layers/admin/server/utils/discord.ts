export const sendAdminDiscordMessage = async (message: {
    content?: string
    embeds?: object[]
}): Promise<boolean> => {
    if (import.meta.dev || !getRuntimeStageConfig().features.discord) return false
    const endpoint = getRuntimeEnvString('LIRIA_DISCORD_ENDPOINT')?.replace(/\/+$/, '')
    const token = getRuntimeEnvString('LIRIA_DISCORD_ACCESS_TOKEN')
    if (!endpoint || !token) return false
    const response = await fetch(`${endpoint}/admin/message`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
    })
    if (!response.ok) throw new Error(`Discord webhook failed with status ${response.status}`)
    return true
}
