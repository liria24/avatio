import { emails } from '@@/database/schema'

const log = logger('cloudflare:email')
const MAX_INBOUND_EMAIL_BYTES = 5 * 1024 * 1024

const readBoundedBytes = async (
    stream: ReadableStream<Uint8Array>,
    maxBytes: number,
): Promise<ArrayBuffer | null> => {
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value) continue
            total += value.byteLength
            if (total > maxBytes) {
                await reader.cancel().catch(() => undefined)
                return null
            }
            chunks.push(value)
        }
    } finally {
        reader.releaseLock()
    }
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.byteLength
    }
    return out.buffer
}

export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook('cloudflare:email', async ({ message }) => {
        if (message.rawSize > MAX_INBOUND_EMAIL_BYTES) {
            message.setReject('Message exceeds maximum allowed size.')
            return
        }
        const raw = await readBoundedBytes(
            message.raw as unknown as ReadableStream<Uint8Array>,
            MAX_INBOUND_EMAIL_BYTES,
        )
        if (!raw) {
            message.setReject('Message exceeds maximum allowed size.')
            return
        }
        const row = await parseInboundEmail({
            from: message.from,
            to: message.to,
            headers: message.headers,
            raw,
            rawSize: raw.byteLength,
        })
        await useDB().insert(emails).values(row).onConflictDoNothing()
        log.info(`Stored inbound email ${row.messageId}`)
    })
})
