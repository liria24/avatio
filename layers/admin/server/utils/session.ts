import { assertMethod, getHeader, type H3Event } from 'nitro/h3'

export const requireAdminSession = async (event: H3Event) => {
    const session = await requireUserSession(event, { user: { role: 'admin' } })
    assertSessionNotBanned(session)
    return session
}

type AdminSession = Awaited<ReturnType<typeof requireAdminSession>>

export const adminEventHandler = <T = unknown>(
    handler: (ctx: { event: H3Event; session: AdminSession; db: AppDatabase }) => Promise<T> | T,
) =>
    promiseEventHandler(async ({ event, db }) =>
        handler({ event, session: await requireAdminSession(event), db }),
    )

/** Cookie-authenticated HTTP jobs require a deliberate same-application POST. */
export const requireAdminJobRequest = async (event: H3Event) => {
    const session = await requireAdminSession(event)
    assertMethod(event, 'POST')
    const origin = getHeader(event, 'origin')
    let url: URL | null = null
    if (origin)
        try {
            url = new URL(origin)
        } catch {}
    const allowed = import.meta.dev
        ? [useRuntimeConfig().public.siteUrl]
        : getRuntimeStageConfig(event).trustedOrigins
    if (
        !origin ||
        !url ||
        !['http:', 'https:'].includes(url.protocol) ||
        url.origin !== origin ||
        !allowed.includes(origin)
    )
        throw serverError.forbidden()
    return session
}
