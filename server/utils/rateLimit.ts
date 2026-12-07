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

export const enforceRateLimit = async ({
    binding,
    key,
}: {
    binding: RateLimitBindingName
    key: string
}) => {
    const limiter = getRuntimeEnv()[binding]
    if (!isRateLimitBinding(limiter)) {
        if (getRuntimeEnvString('STAGE') === 'production')
            throw serverError.internalServerError({
                log: {
                    tag: 'rateLimit',
                    message: `Cloudflare Rate Limit binding ${binding} is unavailable.`,
                },
            })
        return
    }
    if (!(await limiter.limit({ key })).success)
        throw serverError.tooManyRequests({
            responseMessage: 'Too many requests. Please try again later.',
        })
}
