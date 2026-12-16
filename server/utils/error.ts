import { getReasonPhrase, StatusCodes } from 'http-status-codes'

interface ServerErrorOptions {
    log?: { tag?: string; message: string }
    responseMessage?: string
}

const fail =
    (status: StatusCodes) =>
    (options?: ServerErrorOptions): never => {
        if (options?.log) logger(options.log.tag ?? 'server:error').error(options.log.message)
        throw createError({
            status,
            statusText: getReasonPhrase(status),
            message: options?.responseMessage,
        })
    }

export const serverError = {
    badRequest: fail(StatusCodes.BAD_REQUEST),
    unauthorized: fail(StatusCodes.UNAUTHORIZED),
    forbidden: fail(StatusCodes.FORBIDDEN),
    notFound: fail(StatusCodes.NOT_FOUND),
    conflict: fail(StatusCodes.CONFLICT),
    tooManyRequests: fail(StatusCodes.TOO_MANY_REQUESTS),
    internalServerError: fail(StatusCodes.INTERNAL_SERVER_ERROR),
}

const UNIQUE_PATTERNS = [
    'UNIQUE constraint failed',
    'SQLITE_CONSTRAINT_UNIQUE',
    'PRIMARY KEY constraint failed',
    'SQLITE_CONSTRAINT_PRIMARYKEY',
    'duplicate key value violates unique constraint',
]

export const isDatabaseUniqueConflict = (error: unknown) => {
    let current: unknown = error
    for (let depth = 0; depth < 4 && current; depth += 1) {
        const message =
            current instanceof Error ? current.message : typeof current === 'string' ? current : ''
        if (UNIQUE_PATTERNS.some((p) => message.includes(p))) return true
        current = current instanceof Error ? current.cause : undefined
    }
    return false
}
