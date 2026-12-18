import type { CacheInvalidationInput } from '@avatio/core'
import { drizzleAdapter } from '@better-auth/drizzle-adapter/relations-v2'
import { defineServerAuth, type ServerAuthContext } from '@nuxtjs/better-auth/config'
import type { BetterAuthOptions } from 'better-auth'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { nanoid } from 'nanoid'
import { useRequest } from 'nitro/context'
import type { H3Event } from 'nitro/h3'

import { logger } from '../shared/utils/logger'
import { authSchemaOptions } from './utils/authSchemaOptions'
import { dbProxy, schema } from './utils/database'
import { useEvent } from './utils/eventHandler'
import { getRuntimeEnvString, getRuntimeStageConfig } from './utils/runtimeEnv'

const authLog = logger('better-auth')
const logBetterAuthError = (message: string, args: unknown[]) => {
    const detail = args.find((arg): arg is Error => arg instanceof Error)?.message
    const summary = message || 'Better Auth request failed'
    authLog.error(detail ? `${summary}: ${detail}` : summary)
}

type CacheInvalidationEvent = H3Event & {
    context: H3Event['context'] & {
        userDeletionCacheResources?: Map<string, CacheInvalidationInput>
    }
}
const getCurrentEvent = (): CacheInvalidationEvent | null => {
    try {
        return useEvent() as CacheInvalidationEvent
    } catch {
        try {
            const req = useRequest() as Request & { runtime?: Record<string, unknown> }
            return { req, runtime: req.runtime, context: {} } as unknown as CacheInvalidationEvent
        } catch {
            return null
        }
    }
}

export const createAvatioAuthOptions = ({ runtimeConfig }: ServerAuthContext) => {
    const config = getRuntimeStageConfig()
    const siteUrl = (runtimeConfig.public as { siteUrl?: unknown } | undefined)?.siteUrl
    const twitterClientSecret = getRuntimeEnvString('TWITTER_CLIENT_SECRET')
    const discordClientId = getRuntimeEnvString('DISCORD_CLIENT_ID')
    const discordClientSecret = getRuntimeEnvString('DISCORD_CLIENT_SECRET')
    const loadCacheAndDb = () =>
        Promise.all([import('./utils/edgeCache'), import('./utils/database')])
    const syncDiscordAdminsAfterChange = async (event?: H3Event | null) => {
        const [{ syncDiscordAdminsSafe }, { useDB }] = await Promise.all([
            import('./utils/discord'),
            import('./utils/database'),
        ])
        await syncDiscordAdminsSafe({ db: useDB(), event: event ?? undefined })
    }

    return {
        ...authSchemaOptions,
        appName: 'Avatio',
        database: drizzleAdapter(dbProxy, { provider: 'sqlite', schema, usePlural: true }),
        trustedOrigins: import.meta.dev
            ? [
                  typeof siteUrl === 'string' ? siteUrl : 'http://localhost:3000',
                  'http://127.0.0.1:3000',
              ]
            : config.trustedOrigins,
        user: {
            ...authSchemaOptions.user,
            deleteUser: {
                enabled: true,
                beforeDelete: async (user) => {
                    const [{ countRemainingActiveAdmins }, { useDB }] = await Promise.all([
                        import('./utils/adminSafety'),
                        import('./utils/database'),
                    ])
                    const db = useDB()
                    const record = await db.query.users.findFirst({
                        where: { id: { eq: user.id } },
                        columns: { role: true, banned: true },
                    })
                    if (
                        record?.role === 'admin' &&
                        !record.banned &&
                        (await countRemainingActiveAdmins(db, user.id)) === 0
                    )
                        throw new APIError('BAD_REQUEST', {
                            message: 'Cannot delete the last remaining active admin.',
                        })
                },
            },
        },
        session: {
            expiresIn: 60 * 60 * 24 * 30,
            updateAge: 60 * 60 * 24,
            cookieCache: { enabled: false },
        },
        // Prerender initializes an anonymous session without a Worker/D1 binding.
        rateLimit: { ...authSchemaOptions.rateLimit, enabled: !import.meta.prerender },
        emailAndPassword: { enabled: Boolean(import.meta.dev) },
        account: {
            ...authSchemaOptions.account,
            accountLinking: {
                enabled: true,
                trustedProviders: ['discord'],
                allowDifferentEmails: true,
                disableImplicitLinking: true,
                updateUserInfoOnLink: false,
            },
        },
        socialProviders: {
            ...(config.twitterClientId && twitterClientSecret
                ? {
                      twitter: {
                          clientId: config.twitterClientId,
                          clientSecret: twitterClientSecret,
                          mapProfileToUser: async ({ data: p }) => ({
                              username: p.username,
                              displayUsername: p.username,
                              email: p.email,
                              name: p.name,
                              bio: p.description,
                              image: p.profile_image_url?.replace(/_normal\.jpg$/, '_400x400.jpg'),
                              emailVerified: true,
                          }),
                      },
                  }
                : {}),
            ...(discordClientId && discordClientSecret
                ? {
                      discord: {
                          clientId: discordClientId,
                          clientSecret: discordClientSecret,
                          disableDefaultScope: true,
                          scope: ['identify'],
                          disableSignUp: true,
                          disableImplicitSignUp: true,
                          prompt: 'consent' as const,
                      },
                  }
                : {}),
        },
        hooks: {
            before: createAuthMiddleware(async (ctx) => {
                const rawBody =
                    ctx.body && typeof ctx.body === 'object'
                        ? (ctx.body as Record<string, unknown>)
                        : {}
                const requestedProvider =
                    typeof rawBody.provider === 'string'
                        ? rawBody.provider.trim().toLowerCase()
                        : undefined
                if (ctx.path === '/sign-in/social' && requestedProvider === 'discord')
                    throw new APIError('FORBIDDEN', { message: 'Discord sign-in is disabled.' })
                if (ctx.path === '/link-social' && requestedProvider === 'discord') {
                    const session = await getSessionFromCtx(ctx)
                    if (!session?.user?.id)
                        throw new APIError('UNAUTHORIZED', { message: 'Authentication required.' })
                    if (session.user.role !== 'admin' || session.user.banned)
                        throw new APIError('FORBIDDEN', { message: 'Admin privileges required.' })
                    return
                }
                if (ctx.path !== '/update-user') return
                const session = await getSessionFromCtx(ctx)
                if (!session?.user?.id)
                    throw new APIError('UNAUTHORIZED', { message: 'Authentication required.' })
                if (session.user.banned)
                    throw new APIError('FORBIDDEN', {
                        message: 'Banned users cannot update profile.',
                    })
                const event = getCurrentEvent()
                if (event) {
                    const [{ assertLegalAgreement }, { useDB }] = await Promise.all([
                        import('./utils/legal'),
                        import('./utils/database'),
                    ])
                    await assertLegalAgreement(event, useDB(), session.user.id).catch((err) => {
                        throw new APIError('FORBIDDEN', {
                            message:
                                err instanceof Error
                                    ? err.message
                                    : 'You must agree to the latest legal documents before continuing.',
                        })
                    })
                }
                if ('name' in rawBody && rawBody.name !== undefined) {
                    if (
                        typeof rawBody.name !== 'string' ||
                        rawBody.name.trim().length < 1 ||
                        rawBody.name.trim().length > 100
                    ) {
                        throw new APIError('BAD_REQUEST', { message: 'Invalid user name.' })
                    }
                }
                if ('image' in rawBody && rawBody.image !== undefined && rawBody.image !== null) {
                    if (typeof rawBody.image !== 'string')
                        throw new APIError('BAD_REQUEST', { message: 'Invalid avatar image URL.' })
                    if (rawBody.image !== session.user.image) {
                        const { isOwnedAvatarUrl } = await import('./utils/setups/images')
                        if (!(await isOwnedAvatarUrl(rawBody.image, session.user.id))) {
                            throw new APIError('BAD_REQUEST', {
                                message: 'Invalid avatar image URL.',
                            })
                        }
                    }
                }
            }),
        },
        databaseHooks: {
            user: {
                create: {
                    before: async (user) => {
                        let image = user.image
                        const username =
                            user.username ?? (import.meta.dev ? `local_${nanoid(12)}` : null)
                        if (image) {
                            try {
                                const parsedImage = new URL(image)
                                const host = parsedImage.hostname.toLowerCase()
                                if (
                                    parsedImage.protocol !== 'https:' ||
                                    (host !== 'pbs.twimg.com' && host !== 'abs.twimg.com')
                                ) {
                                    image = null
                                } else {
                                    const { getFileStorage } =
                                        await import('./utils/infrastructure')
                                    image = (
                                        await getFileStorage().importFromUrl({
                                            sourceUrl: image,
                                            destinationKey: `avatar/${nanoid(16)}.jpg`,
                                        })
                                    ).url
                                }
                            } catch {
                                image = null
                            }
                        }
                        return {
                            data: {
                                ...user,
                                image,
                                username,
                                displayUsername: user.displayUsername ?? username,
                                lastAgreedToTerms: null,
                            },
                        }
                    },
                },
                update: {
                    after: async (user) => {
                        const event = getCurrentEvent()
                        if (!event) return
                        const [{ invalidateUserContentCache }, { useDB }] = await loadCacheAndDb()
                        await invalidateUserContentCache(
                            event,
                            useDB(),
                            user.id,
                            'better auth user update',
                            { includePopularAvatars: true },
                        )
                    },
                },
                delete: {
                    before: async (user) => {
                        const event = getCurrentEvent()
                        if (!event) return
                        const [{ getUserContentCacheResources }, { useDB }] = await loadCacheAndDb()
                        event.context.userDeletionCacheResources ??= new Map()
                        event.context.userDeletionCacheResources.set(
                            user.id,
                            await getUserContentCacheResources(useDB(), user.id),
                        )
                    },
                    after: async (user) => {
                        const event = getCurrentEvent()
                        if ('role' in user && user.role === 'admin')
                            await syncDiscordAdminsAfterChange(event)
                        if (!event) return
                        const { EDGE_CACHE_TAGS, invalidateCacheResources } =
                            await import('./utils/edgeCache')
                        const resources =
                            event.context.userDeletionCacheResources?.get(user.id) ?? {}
                        event.context.userDeletionCacheResources?.delete(user.id)
                        await invalidateCacheResources(
                            event,
                            {
                                ...resources,
                                collections: [
                                    ...(resources.collections ?? []),
                                    EDGE_CACHE_TAGS.popularAvatars,
                                ],
                            },
                            'better auth user delete',
                        )
                    },
                },
            },
            account: {
                create: {
                    before: async (account) => {
                        if (account.providerId !== 'discord') return
                        const { useDB } = await import('./utils/database')
                        const owner = await useDB().query.users.findFirst({
                            where: { id: { eq: account.userId } },
                            columns: { role: true, banned: true },
                        })
                        if (!owner || owner.role !== 'admin' || owner.banned) return false
                    },
                    after: async (account) => {
                        if (account.providerId !== 'discord') return
                        await syncDiscordAdminsAfterChange(getCurrentEvent())
                    },
                },
                delete: {
                    after: async (account) => {
                        if (account.providerId !== 'discord') return
                        await syncDiscordAdminsAfterChange(getCurrentEvent())
                    },
                },
            },
        },
        onAPIError: { onError: (error) => logBetterAuthError('API error', [error]) },
        logger: {
            level: 'error',
            disableColors: true,
            log: (_level, message, ...args) => logBetterAuthError(message, args),
        },
        advanced: {
            ...authSchemaOptions.advanced,
            ipAddress: {
                ipAddressHeaders: import.meta.dev
                    ? ['cf-connecting-ip', 'x-forwarded-for', 'x-real-ip']
                    : ['cf-connecting-ip'],
            },
            useSecureCookies: !import.meta.dev,
        },
    } satisfies BetterAuthOptions
}

export default defineServerAuth(createAvatioAuthOptions)
