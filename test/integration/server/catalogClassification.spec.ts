import { SQLiteCatalogRepository } from '@avatio/cloudflare'
import type { CatalogClassificationResult } from '@avatio/core'
import { eq } from 'drizzle-orm'
import type { H3Event } from 'nitro/h3'
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'

import { catalogItems, itemSources } from '../../../database/schema'
import { createTestDb } from '../../helpers/d1'

let ctx: ReturnType<typeof createTestDb>
let repo: SQLiteCatalogRepository
const classify = vi.fn<() => Promise<CatalogClassificationResult>>()

beforeEach(() => {
    ctx = createTestDb()
    repo = new SQLiteCatalogRepository(
        ctx.db,
        async (q) => (await ctx.db.batch([q[0]!, ...q.slice(1)])) as unknown[],
    )
    classify.mockReset()
    for (const [k, v] of Object.entries({
        logger: () => ({ warn: vi.fn() }),
        getCatalogItemClassifier: () => ({ model: 'typesafe/jev', classifier: { classify } }),
        invalidateCacheResources: vi.fn(async () => undefined),
        EDGE_CACHE_TAGS: { items: 'items' },
    }))
        vi.stubGlobal(k, v)
})
afterEach(() => {
    ctx.sqlite.close()
    vi.unstubAllGlobals()
    vi.resetModules()
})

it('applies only current high-confidence classifications and preserves manual overrides', async () => {
    classify
        .mockResolvedValueOnce({
            category: 'avatar',
            confidence: 0.84,
            probabilities: { avatar: 0.84, unknown: 0.16 },
            model: 'jev-1.13.0',
        })
        .mockResolvedValueOnce({
            category: 'unknown',
            confidence: 0.99,
            probabilities: { avatar: 0.01, unknown: 0.99 },
            model: 'jev-1.13.0',
        })
        .mockResolvedValueOnce({
            category: 'avatar',
            confidence: 0.85,
            probabilities: { avatar: 0.85, unknown: 0.15 },
            model: 'jev-1.13.0',
        })

    const ref = {
        providerKey: 'booth',
        externalId: '123',
        canonicalUrl: 'https://booth.pm/items/123',
    }
    const created = await repo.ensureSource(ref)
    const now = new Date()
    const lease = (await repo.claimDueSource(
        created.id,
        now,
        new Date(now.getTime() + 30_000),
        true,
    ))!
    await repo.completeSourceSync({
        sourceId: created.id,
        leaseToken: lease.token,
        availability: 'available',
        successful: true,
        snapshot: {
            reference: ref,
            name: 'Avatar',
            image: null,
            price: null,
            popularityCount: null,
            nsfw: false,
            category: null,
            metadata: { description: 'A VR avatar' },
            publisherSourceId: null,
        },
        checkedAt: now,
        nextCheckAt: new Date(now.getTime() + 60_000),
    })
    let source = (await repo.findSource(created.id))!
    const { classifyCatalogSource } = await import('../../../server/utils/catalog/classification')
    const bumpAndClassify = async (displayName: string) => {
        await ctx.db
            .update(itemSources)
            .set({ displayName, updatedAt: new Date(source.updatedAt.getTime() + 1) })
            .where(eq(itemSources.id, source.id))
        source = (await repo.findSource(source.id))!
        await classifyCatalogSource({} as H3Event, repo, source)
    }

    await classifyCatalogSource({} as H3Event, repo, source)
    await classifyCatalogSource({} as H3Event, repo, source)
    expect(classify).toHaveBeenCalledOnce()
    expect(await repo.findItem(source.itemId)).toMatchObject({
        categoryOverride: null,
        categoryOverrideOrigin: null,
    })
    expect(await repo.findClassification(source.itemId)).toMatchObject({
        status: 'uncertain',
        confidence: 0.84,
    })

    await bumpAndClassify('Updated Avatar')
    expect(await repo.findItem(source.itemId)).toMatchObject({
        categoryOverride: null,
        categoryOverrideOrigin: null,
    })
    expect(await repo.findClassification(source.itemId)).toMatchObject({
        status: 'uncertain',
        category: 'unknown',
        confidence: 0.99,
    })

    await bumpAndClassify('Categorized Avatar')
    expect(await repo.findItem(source.itemId)).toMatchObject({
        categoryOverride: 'avatar',
        categoryOverrideOrigin: 'ai',
    })

    await ctx.db
        .update(catalogItems)
        .set({ categoryOverride: 'clothing', categoryOverrideOrigin: 'manual' })
        .where(eq(catalogItems.id, source.itemId))
    await bumpAndClassify('Another Avatar')
    expect(classify).toHaveBeenCalledTimes(3)
    expect(await repo.findItem(source.itemId)).toMatchObject({
        categoryOverride: 'clothing',
        categoryOverrideOrigin: 'manual',
    })
})
