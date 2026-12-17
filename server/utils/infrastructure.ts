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

const DEFAULT_HTTP_TIMEOUT_MS = 5_000
const DEFAULT_PROVIDER_MAX_BYTES = 2 * 1024 * 1024
const DEFAULT_IMPORT_MAX_BYTES = 5 * 1024 * 1024

const fetchBounded = async (
    url: string,
    options: {
        timeoutMs?: number
        maxBytes?: number
        allowedHosts?: readonly string[]
        headers?: HeadersInit
    } = {},
): Promise<{ status: number; ok: boolean; contentType: string | null; bytes: Uint8Array }> => {
    if (!isSafeHttpUrl(url)) throw new Error('Unsupported URL protocol.')
    const parsed = new URL(url)
    if (options.allowedHosts && !options.allowedHosts.includes(parsed.hostname.toLowerCase()))
        throw new Error('URL host is not allowed.')

    const timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS
    const maxBytes = options.maxBytes ?? DEFAULT_PROVIDER_MAX_BYTES
    const response = await fetch(url, {
        ...(options.headers ? { headers: options.headers } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
    })

    const contentType = response.headers.get('content-type')
    const contentLength = Number(response.headers.get('content-length') ?? 0)
    if (Number.isFinite(contentLength) && contentLength > maxBytes)
        throw new Error(`Upstream response exceeded ${maxBytes} bytes.`)

    const reader = response.body?.getReader()
    if (!reader) {
        const buf = new Uint8Array(await response.arrayBuffer())
        if (buf.byteLength > maxBytes)
            throw new Error(`Upstream response exceeded ${maxBytes} bytes.`)
        return { status: response.status, ok: response.ok, contentType, bytes: buf }
    }

    const chunks: Uint8Array[] = []
    let total = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value) continue
            total += value.byteLength
            if (total > maxBytes) {
                await reader.cancel().catch(() => undefined)
                throw new Error(`Upstream response exceeded ${maxBytes} bytes.`)
            }
            chunks.push(value)
        }
    } finally {
        reader.releaseLock()
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }
    return { status: response.status, ok: response.ok, contentType, bytes }
}

const getWaitUntil = (source: {
    waitUntil?: (p: Promise<unknown>) => void
    runtime?: CloudflareContextHolder
    context?: CloudflareContextHolder
}) =>
    source.waitUntil?.bind(source) ??
    source.runtime?.cloudflare?.context?.waitUntil?.bind(source.runtime.cloudflare.context) ??
    source.context?.cloudflare?.context?.waitUntil?.bind(source.context.cloudflare.context)

export const getFeatureFlags = (event?: H3Event) =>
    new CloudflareFeatureFlags(getRuntimeEnv(event).FLAGS)

export const getFileStorage = (): FileStorage => {
    const files = useServerFiles()
    return {
        async importFromUrl({ sourceUrl, destinationKey }) {
            const fetched = await fetchBounded(sourceUrl, {
                timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
                maxBytes: DEFAULT_IMPORT_MAX_BYTES,
            })
            if (!fetched.ok) throw new Error(`File import failed with status ${fetched.status}.`)
            if (!fetched.contentType || !fetched.contentType.toLowerCase().startsWith('image/'))
                throw new Error('Imported file must be an image.')
            await files.upload(
                destinationKey,
                new Blob([new Uint8Array(fetched.bytes)], { type: fetched.contentType }),
                {
                    contentType: fetched.contentType,
                    cacheControl: IMMUTABLE_IMAGE_CACHE_CONTROL,
                },
            )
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
    const safePromise = promise.catch((error) => {
        logger('waitUntil').error('Background task failed:', error)
    })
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
                waitUntil(safePromise)
                return
            }
        } catch {
            // Outside request context (e.g. Cloudflare Queue consumer).
        }
    }
    void safePromise
}

export const providerHttpClient: ProviderHttpClient = {
    async get<T>(url: string) {
        const fetched = await fetchBounded(url, {
            timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
            maxBytes: DEFAULT_PROVIDER_MAX_BYTES,
        })
        if (!fetched.ok) return { status: fetched.status, ok: false, data: null }
        const text = new TextDecoder().decode(fetched.bytes)
        const data = (fetched.contentType ?? '').includes('application/json')
            ? (JSON.parse(text) as T)
            : (text as T)
        return { status: fetched.status, ok: true, data }
    },
}
