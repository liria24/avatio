import { APIError } from 'better-auth/api'
import type { H3Event } from 'nitro/h3'

const resolveClientIpFromHeaders = (headers: Headers): string => {
    const cfIp = headers.get('cf-connecting-ip')?.trim()
    if (cfIp) return cfIp
    if (!import.meta.dev) return 'missing-ip'
    const xff = headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    if (xff) return xff
    const realIp = headers.get('x-real-ip')?.trim()
    if (realIp) return realIp
    return '127.0.0.1'
}

const resolveClientIp = (event: H3Event): string => {
    const cfIp = getHeader(event, 'cf-connecting-ip')?.trim()
    if (cfIp) return cfIp
    if (!import.meta.dev) return 'missing-ip'
    const xff = getHeader(event, 'x-forwarded-for')?.split(',')[0]?.trim()
    if (xff) return xff
    const realIp = getHeader(event, 'x-real-ip')?.trim()
    if (realIp) return realIp
    return getRequestIP(event) || '127.0.0.1'
}

const resolveFingerprintSecret = (event?: H3Event, fallbackSecret?: string) => {
    if (fallbackSecret) return fallbackSecret
    let secret = getRuntimeEnvString('NUXT_BETTER_AUTH_SECRET', event)
    if (!secret && import.meta.dev) {
        try {
            const configSecret = useRuntimeConfig().betterAuthSecret
            secret = typeof configSecret === 'string' && configSecret ? configSecret : undefined
        } catch {
            // Standalone runtimes outside Nitro do not provide runtime config.
        }
        secret ||= 'dev-local-fingerprint-secret'
    }
    return secret
}

const signFingerprintIp = async (ip: string, secret: string): Promise<string> => {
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

export const getFingerprint = async (eventArg?: H3Event) => {
    const event = eventArg ?? useEvent()
    const secret = resolveFingerprintSecret(event)
    if (!secret)
        throw serverError.internalServerError({
            log: { tag: 'fingerprint', message: 'NUXT_BETTER_AUTH_SECRET is unavailable.' },
        })
    return signFingerprintIp(resolveClientIp(event), secret)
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
    return signFingerprintIp(resolveClientIpFromHeaders(headers), secret)
}
