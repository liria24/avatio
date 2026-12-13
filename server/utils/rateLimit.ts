import type { H3Event } from 'nitro/h3'

type RateLimitBindingName =
    | 'RATE_LIMIT_USER_ACTION'
    | 'RATE_LIMIT_IMAGE'
    | 'RATE_LIMIT_DRAFT'
    | 'RATE_LIMIT_ITEM_RESOLUTION'

interface RateLimitBinding {
    limit(options: { key: string }): Promise<{ success: boolean }>
}

const isRateLimitBinding = (b: unknown): b is RateLimitBinding =>
    typeof b === 'object' && b !== null && 'limit' in b && typeof b.limit === 'function'

const resolveCurrentEvent = (event?: H3Event): H3Event | undefined => {
    if (event) return event
    try {
        return useEvent()
    } catch {
        return undefined
    }
}

export const enforceRateLimit = async ({
    binding,
    key,
    event,
}: {
    binding: RateLimitBindingName
    key: string
    event?: H3Event
}) => {
    const limiter = getRuntimeEnv(resolveCurrentEvent(event))[binding]
    if (!isRateLimitBinding(limiter)) {
        if (import.meta.dev) return
        throw serverError.internalServerError({
            log: {
                tag: 'rateLimit',
                message: `Cloudflare Rate Limit binding ${binding} is unavailable.`,
            },
        })
    }
    if (!(await limiter.limit({ key })).success)
        throw serverError.tooManyRequests({
            responseMessage: 'Too many requests. Please try again later.',
        })
}
