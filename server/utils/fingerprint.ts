import { APIError } from 'better-auth/api'
import type { H3Event } from 'nitro/h3'

const resolveClientIpFromHeaders = (headers: Headers): string => {
    const cfIp = headers.get('cf-connecting-ip')?.trim()
    if (cfIp) return cfIp
    if (!import.meta.dev) return 'missing-ip'
    return (
        headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        headers.get('x-real-ip')?.trim() ||
        '127.0.0.1'
    )
}

const resolveFingerprintSecret = (event?: H3Event, fallbackSecret?: string) => {
    if (fallbackSecret) return fallbackSecret
    let secret = getRuntimeEnvString('NUXT_BETTER_AUTH_SECRET', event)
    if (!secret && import.meta.dev) {
        try {
            const configSecret = useRuntimeConfig().betterAuthSecret
            if (typeof configSecret === 'string' && configSecret) secret = configSecret
        } catch {
            // Standalone runtimes outside Nitro do not provide runtime config.
        }
        secret ||= 'dev-local-fingerprint-secret'
    }
    return secret
}

export const getFingerprintFromHeaders = async (
    headers: Headers,
    options?: { event?: H3Event | null; fallbackSecret?: string },
) => {
    const secret = resolveFingerprintSecret(options?.event ?? undefined, options?.fallbackSecret)
    if (!secret)
        throw new APIError('INTERNAL_SERVER_ERROR', {
            message: 'Fingerprint secret is unavailable.',
        })
    const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
    )
    const sig = await crypto.subtle.sign(
        'HMAC',
        key,
        new TextEncoder().encode(`avatio:fingerprint:v1:${resolveClientIpFromHeaders(headers)}`),
    )
    return [...new Uint8Array(sig)]
        .slice(0, 16)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
}
