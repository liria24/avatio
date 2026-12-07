import { CloudflareCacheInvalidator, CloudflareFeatureFlags } from '@avatio/cloudflare'
import type { CacheInvalidator, FileStorage } from '@avatio/core'
import type { ProviderHttpClient } from '@avatio/nuxt/runtime/server/catalog/providers'
import type { CacheContext } from '@cloudflare/workers-types'
import { useRequest } from 'nitro/context'
import type { H3Event } from 'nitro/h3'

type CloudflareContextHolder = {
    cloudflare?: {
        context?: { cache?: CacheContext; waitUntil?: (promise: Promise<unknown>) => void }
    }
}

type CloudflareEvent = H3Event & {
    runtime?: CloudflareContextHolder
    context?: CloudflareContextHolder
    waitUntil?: (promise: Promise<unknown>) => void
}

const getWaitUntil = (source: {
    waitUntil?: (p: Promise<unknown>) => void
    runtime?: CloudflareContextHolder
    context?: CloudflareContextHolder
}) =>
    source.waitUntil ??
    source.runtime?.cloudflare?.context?.waitUntil?.bind(source.runtime.cloudflare.context) ??
    source.context?.cloudflare?.context?.waitUntil?.bind(source.context.cloudflare.context)

export const getFeatureFlags = (event?: H3Event) =>
    new CloudflareFeatureFlags(getRuntimeEnv(event).FLAGS)

export const getFileStorage = (): FileStorage => {
    const files = useServerFiles()
    return {
        async importFromUrl({ sourceUrl, destinationKey }) {
            const response = await fetch(sourceUrl)
            if (!response.ok) throw new Error(`File import failed with status ${response.status}.`)
            await files.upload(destinationKey, await response.blob(), {
                contentType: response.headers.get('content-type') ?? undefined,
            })
            return { key: destinationKey, url: await files.url(destinationKey) }
        },
    }
}

export const createCacheInvalidator = (cache?: CacheContext): CacheInvalidator =>
    new CloudflareCacheInvalidator(cache)

export const getCacheInvalidator = (event: H3Event): CacheInvalidator => {
    const cfEvent = event as CloudflareEvent
    return createCacheInvalidator(
        (cfEvent.runtime?.cloudflare?.context ?? cfEvent.context?.cloudflare?.context)?.cache,
    )
}

export const runAfterResponse = (promise: Promise<unknown>) => {
    for (const resolve of [
        () => getWaitUntil(useEvent() as CloudflareEvent),
        () =>
            getWaitUntil(
                useRequest() as Request & {
                    waitUntil?: (p: Promise<unknown>) => void
                    runtime?: CloudflareContextHolder
                },
            ),
    ]) {
        try {
            const waitUntil = resolve()
            if (waitUntil) {
                waitUntil(promise)
                return
            }
        } catch {
            // Outside request context (e.g. Cloudflare Queue consumer).
        }
    }
    void promise.catch((error) => logger('waitUntil').error('Background task failed:', error))
}

export const providerHttpClient: ProviderHttpClient = {
    async get<T>(url: string) {
        const response = await fetch(url)
        const data = response.ok
            ? (((response.headers.get('content-type') ?? '').includes('application/json')
                  ? await response.json()
                  : await response.text()) as T)
            : null
        return { status: response.status, ok: response.ok, data }
    },
}
