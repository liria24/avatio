import { SQLiteCatalogRepository } from '@avatio/cloudflare'
import type { ProviderFetchResult } from '@avatio/core/catalog'
import { createError, type H3Event } from 'nitro/h3'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { queryCatalogItem } from '../../../server/utils/catalog/query'
import { createTestDb, qAll, qCount } from '../../helpers/d1'

let ctx: ReturnType<typeof createTestDb>
let repo: SQLiteCatalogRepository
let background: Promise<unknown>[]
const fetchSource = vi.fn<() => Promise<ProviderFetchResult>>()
const [rateLimit, classifySource] = [vi.fn(), vi.fn()]

beforeEach(() => {
    ctx = createTestDb()
    repo = new SQLiteCatalogRepository(
        ctx.db,
        async (q) => (await ctx.db.batch([q[0]!, ...q.slice(1)])) as unknown[],
    )
    background = []
    rateLimit.mockReset().mockResolvedValue(undefined)
    classifySource.mockReset().mockResolvedValue(undefined)
    fetchSource.mockReset().mockResolvedValue({
        status: 'available',
        snapshot: {
            reference: {
                providerKey: 'booth',
                externalId: '123',
                canonicalUrl: 'https://booth.pm/items/123',
            },
            name: 'Avatar',
            image: null,
            price: null,
            popularityCount: null,
            nsfw: false,
            category: { rawKey: '208', mappedCategory: 'avatar' },
            metadata: {},
            publisherSourceId: null,
        },
    })
    for (const [k, v] of Object.entries({
        logger: () => ({ warn: vi.fn() }),
        createError,
        queryCatalogItem,
        getCatalogRepository: () => repo,
        getCatalogProviderRegistry: async () => ({ get: () => ({ fetch: fetchSource }) }),
        getCacheInvalidator: () => ({ invalidate: vi.fn() }),
        enforceRateLimit: rateLimit,
        runAfterResponse: (p: Promise<unknown>) => background.push(p),
        enqueueReferencedCatalogSources: async () => undefined,
        classifyCatalogSource: classifySource,
        generateCatalogDisplayName: async () => 'Short name',
        invalidateCacheResources: vi.fn(),
        EDGE_CACHE_TAGS: { items: 'items' },
    }))
        vi.stubGlobal(k, v)
})
afterEach(async () => {
    await Promise.all(background)
    ctx.sqlite.close()
    vi.unstubAllGlobals()
    vi.resetModules()
})

const resolve = async (input = 'https://booth.pm/items/123') =>
    (await import('../../../server/utils/catalog/resolution')).resolveCatalogReference(
        {} as H3Event,
        ctx.db,
        input,
        'user',
    )

it('resolves once, reuses canonical identity on normalized refs, and classifies synchronously', async () => {
    const item = await resolve()
    expect(item?.id).not.toBe('123')
    expect(item?.primarySource).toMatchObject({
        externalId: '123',
        availability: 'available',
        syncState: 'fresh',
    })
    await Promise.all(background)
    expect((await resolve(item!.id))?.id).toBe(item!.id)
    expect((await resolve())?.id).toBe(item!.id)
    expect(fetchSource).toHaveBeenCalledTimes(1)
    expect(rateLimit).toHaveBeenCalledTimes(2)
    expect(rateLimit).toHaveBeenCalledWith({
        binding: 'RATE_LIMIT_ITEM_RESOLUTION',
        key: 'user',
        event: {},
    })
    expect(classifySource).toHaveBeenCalledTimes(2)
    expect((await repo.findSource(item!.primarySource!.id))?.syncLeaseToken).toBeNull()

    expect((await resolve('https://booth.pm/items/00123'))?.id).toBe(item?.id)
    expect(qCount(ctx.sqlite, 'catalog_items')).toBe(1)
    expect(qAll(ctx.sqlite, 'SELECT external_id FROM item_sources')).toEqual([
        { external_id: '123' },
    ])
    expect(fetchSource).toHaveBeenCalledTimes(1)
})

it('rejects unsupported refs, enforces rate limits before writes, and separates transient errors from withdrawal', async () => {
    await expect(resolve('https://private.example/items/123')).rejects.toMatchObject({
        statusCode: 400,
    })
    rateLimit.mockRejectedValueOnce(createError({ statusCode: 429 }))
    await expect(resolve()).rejects.toMatchObject({ statusCode: 429 })
    expect(fetchSource).not.toHaveBeenCalled()
    expect(qCount(ctx.sqlite, 'catalog_items')).toBe(0)

    await repo.ensureSource({
        providerKey: 'booth',
        externalId: '123',
        canonicalUrl: 'https://booth.pm/items/123',
    })
    fetchSource.mockResolvedValueOnce({ status: 'transient_error', errorKind: 'timeout' })
    await expect(resolve()).rejects.toMatchObject({ statusCode: 503 })
    expect(await repo.findSourceByExternalId('booth', '123')).toMatchObject({
        availability: 'unknown',
        syncState: 'error',
        syncLeaseToken: null,
    })
    ctx.sqlite.exec('UPDATE item_sources SET next_check_at = 0')
    fetchSource.mockRejectedValueOnce(new Error('Publisher write failed'))
    await expect(resolve()).rejects.toThrow('Publisher write failed')
    expect(await repo.findSourceByExternalId('booth', '123')).toMatchObject({
        availability: 'unknown',
        syncState: 'stale',
        syncLeaseToken: null,
    })
})
