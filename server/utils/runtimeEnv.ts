import type { H3Event } from 'nitro/h3'

import { getStageConfig } from '../../config/environment'
import type { AvatioWorkerEnv } from '../types/cloudflare'

type RuntimeEnv = Partial<AvatioWorkerEnv>
type CloudflareEvent = H3Event & {
    req?: { runtime?: { cloudflare?: { env?: RuntimeEnv } } }
    runtime?: { cloudflare?: { env?: RuntimeEnv } }
    context?: { cloudflare?: { env?: RuntimeEnv } }
}

const getGlobalRuntimeEnv = (): RuntimeEnv | undefined =>
    (globalThis as typeof globalThis & { __env__?: RuntimeEnv }).__env__

export const getRuntimeEnv = (event?: H3Event): RuntimeEnv => {
    if (import.meta.prerender) return {}
    const cfEvent = event as CloudflareEvent | undefined
    return (
        cfEvent?.req?.runtime?.cloudflare?.env ??
        cfEvent?.runtime?.cloudflare?.env ??
        cfEvent?.context?.cloudflare?.env ??
        getGlobalRuntimeEnv() ??
        {}
    )
}

export const getRuntimeEnvString = (name: keyof RuntimeEnv, event?: H3Event) => {
    const value = getRuntimeEnv(event)[name]
    if (typeof value === 'string' && value) return value
    if (import.meta.dev && process.env[name]) return process.env[name]
}

export const getRuntimeStageConfig = (event?: H3Event) =>
    getStageConfig(
        import.meta.dev || import.meta.prerender
            ? 'development'
            : (getRuntimeEnvString('STAGE', event) ?? ''),
    )
