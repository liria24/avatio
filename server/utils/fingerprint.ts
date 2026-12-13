import type { H3Event } from 'nitro/h3'

const resolveClientIp = (event: H3Event): string | undefined => {
    const cfIp = getHeader(event, 'cf-connecting-ip')?.trim()
    if (cfIp) return cfIp
    if (!import.meta.dev) return undefined
    const xff = getHeader(event, 'x-forwarded-for')?.split(',')[0]?.trim()
    if (xff) return xff
    const realIp = getHeader(event, 'x-real-ip')?.trim()
    if (realIp) return realIp
    return getRequestIP(event) || '127.0.0.1'
}

export const getFingerprint = async (eventArg?: H3Event) => {
    const event = eventArg ?? useEvent()
    const ip = resolveClientIp(event) ?? 'missing-ip'
    let secret = getRuntimeEnvString('NUXT_BETTER_AUTH_SECRET', event)
    if (!secret && import.meta.dev) {
        const configSecret = useRuntimeConfig().betterAuthSecret
        secret =
            typeof configSecret === 'string' && configSecret
                ? configSecret
                : 'dev-local-fingerprint-secret'
    }
    if (!secret)
        throw serverError.internalServerError({
            log: { tag: 'fingerprint', message: 'NUXT_BETTER_AUTH_SECRET is unavailable.' },
        })

    const encoder = new TextEncoder()
    const cryptoKey = await crypto.subtle.importKey(
        'raw',
        encoder.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
    )
    const signature = await crypto.subtle.sign(
        'HMAC',
        cryptoKey,
        encoder.encode(`avatio:fingerprint:v1:${ip}`),
    )
    return [...new Uint8Array(signature)]
        .slice(0, 16)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
}
