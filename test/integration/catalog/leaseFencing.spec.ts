import { SQLiteCatalogRepository } from '@avatio/cloudflare'
import type { ProviderSnapshot } from '@avatio/core/catalog'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { createTestDb } from '../../helpers/d1'

describe('Catalog D1 lease fencing', () => {
    let ctx: ReturnType<typeof createTestDb>
    let repo: SQLiteCatalogRepository
    const snapshot: ProviderSnapshot = {
        reference: {
            providerKey: 'booth',
            externalId: '123',
            canonicalUrl: 'https://booth.pm/ja/items/123',
        },
        name: 'New snapshot',
        image: null,
        price: null,
        popularityCount: 1,
        nsfw: false,
        category: null,
        metadata: {},
        publisherSourceId: null,
    }
    const syncOk = (sourceId: string, leaseToken: string, snap = snapshot, checkedAt = 1) =>
        repo.completeSourceSync({
            sourceId,
            leaseToken,
            successful: true,
            snapshot: snap,
            availability: 'available',
            checkedAt: new Date(checkedAt),
            nextCheckAt: new Date(3000),
        })

    beforeEach(() => {
        ctx = createTestDb()
        repo = new SQLiteCatalogRepository(
            ctx.db,
            async (q) => (await ctx.db.batch([q[0]!, ...q.slice(1)])) as unknown[],
        )
        ctx.sqlite.exec(`
            INSERT INTO catalog_items (id) VALUES ('item');
            INSERT INTO item_sources (id, item_id, provider_key, external_id, canonical_url, next_check_at, display_name)
            VALUES ('source', 'item', 'booth', '123', 'https://booth.pm/ja/items/123', 0, 'Original');
        `)
    })
    afterEach(() => {
        ctx.sqlite.close()
        vi.unstubAllGlobals()
    })

    it('refreshes an existing alias without replacing its identity or colliding', async () => {
        ctx.sqlite.exec(`
            INSERT INTO catalog_items (id) VALUES ('alias-item');
            INSERT INTO item_sources (id, item_id, provider_key, external_id, canonical_url, next_check_at, display_name)
            VALUES ('alias', 'alias-item', 'booth', '123.0', 'https://booth.pm/items/123.0', 0, 'Alias');
        `)
        const lease = await repo.claimDueSource('alias', new Date(0), new Date(1000))
        await syncOk('alias', lease!.token)
        expect(await repo.findSource('alias')).toMatchObject({
            externalId: '123.0',
            canonicalUrl: snapshot.reference.canonicalUrl,
            syncLeaseToken: null,
            syncState: 'fresh',
            snapshot: { name: 'New snapshot' },
        })
    })

    it('claims once while valid, reclaims expired leases, and honors forced refresh', async () => {
        const first = await repo.claimDueSource('source', new Date(0), new Date(1000))
        expect(first).not.toBeNull()
        expect(await repo.claimDueSource('source', new Date(999), new Date(2000))).toBeNull()
        expect(await repo.claimDueSource('source', new Date(999), new Date(2000), true)).toBeNull()
        const second = await repo.claimDueSource('source', new Date(1000), new Date(2000))
        expect(second?.token).not.toBe(first?.token)
        expect(await repo.markSyncStarted('source', first!.token, new Date(1001))).toBeNull()
        await repo.releaseSourceLease(first!)
        expect((await repo.findSource('source'))?.syncLeaseToken).toBe(second?.token)

        await repo.releaseSourceLease(second!)
        ctx.sqlite.exec('UPDATE item_sources SET next_check_at = 2000')
        expect(await repo.claimDueSource('source', new Date(0), new Date(1000))).toBeNull()
        expect(
            await repo.claimDueSource('source', new Date(0), new Date(1000), true),
        ).not.toBeNull()
        expect((await repo.findSource('source'))?.nextCheckAt?.getTime()).toBe(2000)
    })

    it('adopts an unclaimed canonical identity and commits/releases leases atomically', async () => {
        const renamed = {
            ...snapshot,
            reference: {
                ...snapshot.reference,
                externalId: '456',
                canonicalUrl: 'https://booth.pm/items/456',
            },
        }
        const lease = await repo.claimDueSource('source', new Date(0), new Date(1000))
        expect(await syncOk('source', lease!.token, renamed)).toBe('item')
        expect(await repo.findSourceByExternalId('booth', '456')).toMatchObject({
            id: 'source',
            itemId: 'item',
            canonicalUrl: renamed.reference.canonicalUrl,
            syncLeaseToken: null,
            syncState: 'fresh',
        })
        expect(await syncOk('source', lease!.token, snapshot, 2)).toBeNull()
        expect(
            await repo.completeSourceSync({
                sourceId: 'source',
                leaseToken: lease!.token,
                successful: false,
                checkedAt: new Date(2),
                nextCheckAt: new Date(4000),
                errorKind: 'late-failure',
            }),
        ).toBeNull()
        expect(await repo.findSource('source')).toMatchObject({
            externalId: '456',
            canonicalUrl: renamed.reference.canonicalUrl,
        })
    })

    it.each([true, false])(
        'fences completion (successful=%s) after another worker reclaims',
        async (successful) => {
            const lease = await repo.claimDueSource('source', new Date(0), new Date(1000))
            ctx.sqlite.exec(
                "UPDATE item_sources SET sync_lease_token = 'new-owner', sync_lease_until = 2000",
            )
            expect(
                await repo.completeSourceSync({
                    sourceId: 'source',
                    leaseToken: lease!.token,
                    successful,
                    snapshot: successful ? snapshot : undefined,
                    availability: successful ? 'available' : undefined,
                    errorKind: successful ? undefined : 'timeout',
                    checkedAt: new Date(1001),
                    nextCheckAt: new Date(3000),
                }),
            ).toBeNull()
            expect(await repo.findSource('source')).toMatchObject({
                syncLeaseToken: 'new-owner',
                snapshot: { name: 'Original' },
                lastErrorKind: null,
            })
        },
    )
})
