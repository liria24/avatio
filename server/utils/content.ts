import { createGithubContentSource } from '@avatio/nuxt/runtime/server/content/github'
import { createAvatioContentService } from '@avatio/nuxt/runtime/server/content/service'
import type { KVNamespace } from '@cloudflare/workers-types'
import type { H3Event } from 'nitro/h3'
import kvDriver from 'unstorage/drivers/cloudflare-kv-binding'
import { getContentCachePrefix, getStageConfig } from '~~/config/environment'

import { contentConfig } from '#avatio/content-config'

type ContentService = ReturnType<typeof createAvatioContentService>

const log = logger('authoredContent')
const serviceCache = new WeakMap<KVNamespace, ContentService>()

export const getContentService = async (event?: H3Event) => {
    if (import.meta.dev) {
        const { createLocalContentService } =
            await import('@avatio/nuxt/runtime/server/content/local')
        return createLocalContentService(
            contentConfig.contentDirectory,
            contentConfig.locales,
            contentConfig.fallbackLocale,
        )
    }
    const env = getRuntimeEnv(event)
    if (!env.CONTENT_CACHE || !env.STAGE)
        throw createError({ statusCode: 503, message: 'Content configuration is unavailable.' })
    const kv = env.CONTENT_CACHE as KVNamespace
    const cached = serviceCache.get(kv)
    if (cached) return cached
    const service = createAvatioContentService({
        ...createGithubContentSource(getStageConfig(env.STAGE).content),
        ...contentConfig,
        cache: {
            driver: kvDriver({ binding: kv, base: getContentCachePrefix(env.STAGE) }),
            ttl: 300_000,
            swr: false,
        },
        logger: log,
    })
    serviceCache.set(kv, service)
    return service
}
