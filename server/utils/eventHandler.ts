import { AsyncLocalStorage } from 'node:async_hooks'

import { createError, eventHandler, type H3Event } from 'nitro/h3'

const currentEventStorage = new AsyncLocalStorage<H3Event>()

export const useEvent = (): H3Event => {
    const event = currentEventStorage.getStore()
    if (!event) throw new Error('H3 event context is not available.')
    return event
}

interface SessionEventHandlerOptions {
    rejectBannedUser?: boolean
    requireLegalAgreement?: boolean
}

type Session = NonNullable<Awaited<ReturnType<typeof getRequestSession>>>

export const assertSessionNotBanned = (session: Session | null) => {
    if (!session?.user?.banned) return
    throw typeof serverError !== 'undefined' && serverError
        ? serverError.forbidden()
        : createError({ statusCode: 403, statusMessage: 'Forbidden' })
}

interface BetterAuthApiError extends Error {
    statusCode: number
    status?: unknown
    body?: unknown
}

const isBetterAuthApiError = (error: unknown): error is BetterAuthApiError =>
    error instanceof Error &&
    error.name === 'APIError' &&
    'statusCode' in error &&
    typeof error.statusCode === 'number'

const wrapEventHandler = <T>(work: (event: H3Event) => Promise<T> | T) =>
    eventHandler((event) =>
        currentEventStorage.run(event, async () => {
            try {
                return await work(event)
            } catch (error) {
                if (isDatabaseUniqueConflict(error))
                    throw createError({
                        statusCode: 409,
                        statusMessage: 'Conflict',
                        message:
                            'The requested database state conflicts with an existing resource.',
                        cause: error,
                    })
                if (isBetterAuthApiError(error)) {
                    const bodyMessage =
                        typeof error.body === 'object' &&
                        error.body !== null &&
                        'message' in error.body &&
                        typeof error.body.message === 'string'
                            ? error.body.message
                            : undefined
                    throw createError({
                        status: error.statusCode,
                        statusText: typeof error.status === 'string' ? error.status : undefined,
                        message: bodyMessage || error.message,
                        cause: error,
                    })
                }
                throw error
            }
        }),
    )

export const promiseEventHandler = <T = unknown>(
    handler: (ctx: { event: H3Event; db: AppDatabase }) => Promise<T> | T,
) => wrapEventHandler((event) => handler({ event, db: useDB() }))

export const sessionEventHandler = <T = unknown>(
    handler: (ctx: { event: H3Event; session: Session | null; db: AppDatabase }) => Promise<T> | T,
    options?: SessionEventHandlerOptions,
) =>
    wrapEventHandler(async (event) => {
        const session = await getRequestSession(event)
        if (options?.rejectBannedUser) assertSessionNotBanned(session)
        return handler({ event, session, db: useDB() })
    })

export const authedSessionEventHandler = <T = unknown>(
    handler: (ctx: { event: H3Event; session: Session; db: AppDatabase }) => Promise<T> | T,
    options?: SessionEventHandlerOptions,
) =>
    wrapEventHandler(async (event) => {
        const session = await requireUserSession(event)
        if (options?.rejectBannedUser !== false) assertSessionNotBanned(session)
        const db = useDB()
        if (options?.requireLegalAgreement !== false)
            await assertLegalAgreement(event, db, session.user.id)
        return handler({ event, session, db })
    })
