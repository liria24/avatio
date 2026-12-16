import { createError } from 'nitro/h3'
import type { z } from 'zod'

const MAX_BODY_BYTES = 256 * 1024

const unwrap = <T>(
    tag: string,
    result: z.ZodSafeParseSuccess<T> | z.ZodSafeParseError<unknown>,
): T => {
    if (!result.success) {
        if (import.meta.dev) logger(tag).error(result.error)
        throw serverError.badRequest({ responseMessage: 'Validation Error' })
    }
    return result.data
}

const throwPayloadTooLarge = (): never => {
    throw createError({
        statusCode: 413,
        statusMessage: 'Payload Too Large',
        message: 'Request body exceeds maximum size.',
    })
}

export const validateBody = async <T extends z.ZodTypeAny>(
    s: T,
    o?: { sanitize?: boolean },
): Promise<z.infer<T>> => {
    const event = useEvent()
    const rawContentLength = event?.headers?.get?.('content-length')
    const contentLength = rawContentLength ? Number(rawContentLength) : 0
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) throwPayloadTooLarge()

    const parsed = unwrap(
        'validateBody',
        await readValidatedBody(event, (b) => {
            if (typeof b === 'string' && b.length > MAX_BODY_BYTES) throwPayloadTooLarge()
            if (b !== undefined && b !== null && typeof b === 'object') {
                const serialized = JSON.stringify(b)
                if (serialized.length > MAX_BODY_BYTES) throwPayloadTooLarge()
            }
            return s.safeParse(sanitizeObject(b, { html: false }))
        }),
    )
    return o?.sanitize === true ? sanitizeObject(parsed, { html: true }) : parsed
}

export const validateFormData = async <T extends z.ZodTypeAny>(s: T): Promise<z.infer<T>> =>
    unwrap(
        'validateFormData',
        s.safeParse(Object.fromEntries((await readFormData(useEvent())).entries())),
    )

export const validateParams = async <T extends z.ZodTypeAny>(s: T): Promise<z.infer<T>> =>
    unwrap('validateParams', await getValidatedRouterParams(useEvent(), (p) => s.safeParse(p)))

export const validateQuery = async <T extends z.ZodTypeAny>(s: T): Promise<z.infer<T>> =>
    unwrap('validateQuery', await getValidatedQuery(useEvent(), (q) => s.safeParse(q)))
