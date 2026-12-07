import type { CacheInvalidationInput } from '@avatio/core'
import { drizzleAdapter } from '@better-auth/drizzle-adapter/relations-v2'
import { defineServerAuth, type ServerAuthContext } from '@nuxtjs/better-auth/config'
import type { BetterAuthOptions } from 'better-auth'
import { nanoid } from 'nanoid'
import { useRequest } from 'nitro/context'
import type { H3Event } from 'nitro/h3'

import { SESSION_COOKIE_CACHE_MAX_AGE } from '../shared/utils/constants'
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
    context: H3Event['context'] & { userDeletionCacheResources?: CacheInvalidationInput }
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
    const loadCacheAndDb = () =>
        Promise.all([import('./utils/edgeCache'), import('./utils/database')])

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
        user: { ...authSchemaOptions.user, deleteUser: { enabled: true } },
        session: {
            expiresIn: 60 * 60 * 24 * 30,
            updateAge: 60 * 60 * 24,
            cookieCache: { enabled: !import.meta.dev, maxAge: SESSION_COOKIE_CACHE_MAX_AGE },
        },
        // Prerender initializes an anonymous session without a Worker/D1 binding.
        rateLimit: { ...authSchemaOptions.rateLimit, enabled: !import.meta.prerender },
        emailAndPassword: { enabled: Boolean(import.meta.dev) },
        socialProviders:
            config.twitterClientId && twitterClientSecret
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
                : {},
        databaseHooks: {
            user: {
                create: {
                    before: async (user) => {
                        let image = user.image
                        const username =
                            user.username ?? (import.meta.dev ? `local_${nanoid(12)}` : null)
                        if (image) {
                            try {
                                const { getFileStorage } = await import('./utils/infrastructure')
                                image = (
                                    await getFileStorage().importFromUrl({
                                        sourceUrl: image,
                                        destinationKey: `avatar/${nanoid(16)}.jpg`,
                                    })
                                ).url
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
                        event.context.userDeletionCacheResources =
                            await getUserContentCacheResources(useDB(), user.id)
                    },
                    after: async () => {
                        const event = getCurrentEvent()
                        if (!event) return
                        const { EDGE_CACHE_TAGS, invalidateCacheResources } =
                            await import('./utils/edgeCache')
                        const resources = event.context.userDeletionCacheResources ?? {}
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
