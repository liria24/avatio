import {
    CatalogProviderRegistry,
    enqueueDueCatalogSources,
    forceEnqueueCatalogSources,
    syncCatalogSource,
    type CatalogProvider,
    type CatalogRepository,
    type ItemSource,
    type SourceLease,
} from '@avatio/core/catalog'
import { describe, expect, it, vi } from 'vite-plus/test'

const source = (overrides: Partial<ItemSource> = {}): ItemSource => ({
    id: 'source-1',
    itemId: 'catalog-item-1',
    providerKey: 'test',
    externalId: 'external-1',
    canonicalUrl: 'https://catalog.example/external-1',
    publisherSourceId: null,
    primary: true,
    availability: 'available',
    syncState: 'stale',
    snapshot: null,
    lastCheckedAt: null,
    lastSuccessfulSyncAt: null,
    nextCheckAt: new Date(0),
    syncLeaseUntil: null,
    syncLeaseToken: null,
    lastErrorKind: null,
    lastErrorAt: null,
    updatedAt: new Date(0),
    ...overrides,
})

const repo = (impl: Partial<CatalogRepository> = {}): CatalogRepository => ({
    findProviderAdmissionRules: vi.fn(async () => []),
    observeProviderAdmissionOptions: vi.fn(async () => undefined),
    findItem: vi.fn(async () => null),
    findSource: vi.fn(async () => source()),
    findSourceByExternalId: vi.fn(async () => null),
    findClassification: vi.fn(async () => null),
    claimClassification: vi.fn(async () => null),
    completeClassification: vi.fn(async () => undefined),
    failClassification: vi.fn(async () => undefined),
    ensureSource: vi.fn(async () => source()),
    scheduleSourceCheck: vi.fn(async () => true),
    claimDueSource: vi.fn(async () => null),
    releaseSourceLease: vi.fn(async () => undefined),
    markSyncStarted: vi.fn(async () => source({ syncState: 'syncing' })),
    completeSourceSync: vi.fn(async () => 'catalog-item-1'),
    ...impl,
})

const snap = (
    ref: { providerKey: string; externalId: string; canonicalUrl: string },
    name: string,
) => ({
    reference: {
        providerKey: ref.providerKey,
        externalId: ref.externalId,
        canonicalUrl: ref.canonicalUrl,
    },
    name,
    image: null,
    price: null,
    popularityCount: null,
    nsfw: false,
    category: null,
    metadata: {},
    publisherSourceId: null,
})

const lease: SourceLease = { sourceId: 'source-1', token: 'lease-1', expiresAt: new Date(1000) }
const expectedMsg = {
    version: 2,
    type: 'catalog.sync-source',
    sourceId: 'source-1',
    leaseToken: 'lease-1',
}

describe('Catalog source enqueueing & sync state machine', () => {
    it('skips undue sources, deduplicates concurrent claims, releases lease on send error, and supports force enqueue', async () => {
        const queue = { enqueue: vi.fn(async () => undefined) }
        expect(
            (await enqueueDueCatalogSources({ sourceIds: ['source-1'], repository: repo(), queue }))
                .enqueued,
        ).toEqual([])
        expect(queue.enqueue).not.toHaveBeenCalled()

        let leased = false
        const claim = () =>
            repo({ claimDueSource: vi.fn(async () => (leased ? null : ((leased = true), lease))) })
        const concurrent = await Promise.all(
            [0, 1].map(() =>
                enqueueDueCatalogSources({ sourceIds: ['source-1'], repository: claim(), queue }),
            ),
        )
        expect(concurrent.flatMap(({ enqueued }) => enqueued)).toEqual(['source-1'])
        expect(queue.enqueue).toHaveBeenCalledOnce()
        expect(queue.enqueue).toHaveBeenCalledWith(expectedMsg)

        const releaseSourceLease = vi.fn(async () => undefined)
        const failed = await enqueueDueCatalogSources({
            sourceIds: ['source-1'],
            repository: repo({ claimDueSource: vi.fn(async () => lease), releaseSourceLease }),
            queue: { enqueue: vi.fn(async () => Promise.reject(new Error('Queue unavailable'))) },
        })
        expect(failed.failed).toEqual(['source-1'])
        expect(releaseSourceLease).toHaveBeenCalledWith(lease)

        queue.enqueue.mockClear()
        const forced = await forceEnqueueCatalogSources({
            sourceIds: ['source-1', 'missing'],
            queue,
            now: new Date(0),
            repository: repo({
                scheduleSourceCheck: vi.fn(async (id: string) => id === 'source-1'),
                claimDueSource: vi.fn(async () => lease),
            }),
        })
        expect(forced).toMatchObject({ enqueued: ['source-1'], notFound: ['missing'] })
        expect(queue.enqueue).toHaveBeenCalledWith(expectedMsg)
    })

    const run = async (
        provider: CatalogProvider,
        initial = source(),
        impl: Partial<CatalogRepository> = {},
    ) => {
        const [completeSourceSync, invalidate] = [
            vi.fn(async () => initial.itemId),
            vi.fn(async () => undefined),
        ]
        const result = await syncCatalogSource({
            sourceId: initial.id,
            leaseToken: 'lease-1',
            repository: repo({
                markSyncStarted: vi.fn(async () => initial),
                completeSourceSync,
                ...impl,
            }),
            providers: new CatalogProviderRegistry([provider]),
            cacheInvalidator: { invalidate },
            now: new Date('2026-08-24T00:00:00.000Z'),
        })
        return { result, completeSourceSync, invalidate }
    }
    const stubProvider = (fetch: CatalogProvider['fetch']): CatalogProvider => ({
        key: 'test',
        matchUrl: () => null,
        fetch,
    })

    it('handles transient error, confirmed withdrawal, restoration, cache failure, and stale leases', async () => {
        const transient = await run(
            stubProvider(async () => ({
                status: 'transient_error',
                errorKind: 'provider-http-500',
            })),
        )
        expect(transient.result).toMatchObject({
            stale: false,
            result: { status: 'transient_error' },
        })
        expect(transient.completeSourceSync).toHaveBeenCalledWith(
            expect.objectContaining({
                availability: undefined,
                successful: false,
                errorKind: 'provider-http-500',
            }),
        )
        expect(transient.invalidate).not.toHaveBeenCalled()

        const withdrawn = await run(
            stubProvider(async () => ({ status: 'withdrawn', errorKind: 'provider-not-found' })),
        )
        expect(withdrawn.completeSourceSync).toHaveBeenCalledWith(
            expect.objectContaining({ availability: 'withdrawn', successful: true }),
        )
        expect(withdrawn.invalidate).toHaveBeenCalledWith({ items: ['catalog-item-1'] })

        const restored = await run(
            stubProvider(async (ref) => ({ status: 'available', snapshot: snap(ref, 'Restored') })),
            source({ availability: 'withdrawn' }),
        )
        expect(restored.completeSourceSync).toHaveBeenCalledWith(
            expect.objectContaining({ availability: 'available', successful: true }),
        )

        const cacheErr = await syncCatalogSource({
            sourceId: 'source-1',
            leaseToken: 'lease-1',
            repository: repo({ completeSourceSync: vi.fn(async () => 'catalog-item-1') }),
            providers: new CatalogProviderRegistry([
                stubProvider(async () => ({
                    status: 'withdrawn',
                    errorKind: 'provider-not-found',
                })),
            ]),
            cacheInvalidator: {
                invalidate: async () => Promise.reject(new Error('cache unavailable')),
            },
        })
        expect(cacheErr.cacheInvalidationFailed).toBe(true)

        const [markSyncStarted, completeSourceSync, invalidate] = [
            vi.fn(async () => null),
            vi.fn(async () => null),
            vi.fn(),
        ]
        const stale = await syncCatalogSource({
            sourceId: 'source-1',
            leaseToken: 'old',
            repository: repo({ markSyncStarted, completeSourceSync }),
            providers: new CatalogProviderRegistry([]),
            cacheInvalidator: { invalidate },
        })
        expect(stale.stale).toBe(true)
        expect(markSyncStarted).toHaveBeenCalledWith('source-1', 'old', expect.any(Date))
        expect(completeSourceSync).not.toHaveBeenCalled()
        expect(invalidate).not.toHaveBeenCalled()
    })

    it('admits an unknown observed category when an allowed configured tag matches and rejects otherwise', async () => {
        const provider: CatalogProvider = {
            key: 'test',
            matchUrl: () => null,
            admission: {
                match: 'any',
                facets: [
                    { key: 'category', discovery: 'observed' },
                    { key: 'tag', discovery: 'configured-only' },
                ],
            },
            getAdmissionSignals: () => [
                { facetKey: 'category', valueKey: 'new', label: 'New category' },
                { facetKey: 'tag', valueKey: 'vrchat', label: 'VRChat' },
            ],
            fetch: async (ref) => ({ status: 'available', snapshot: snap(ref, 'Admitted by tag') }),
        }
        const observeProviderAdmissionOptions = vi.fn(async () => undefined)
        const admitted = await run(provider, source(), {
            findProviderAdmissionRules: vi.fn(async () => [
                { facetKey: 'tag', valueKey: 'vrchat', decision: 'allow' as const },
            ]),
            observeProviderAdmissionOptions,
        })
        expect(observeProviderAdmissionOptions).toHaveBeenCalledWith(
            'test',
            [{ facetKey: 'category', valueKey: 'new', label: 'New category' }],
            expect.any(Date),
        )
        expect(admitted.completeSourceSync).toHaveBeenCalledWith(
            expect.objectContaining({ availability: 'available', successful: true }),
        )

        const rejected = await run(provider)
        expect(rejected.completeSourceSync).toHaveBeenCalledWith(
            expect.objectContaining({
                availability: 'policy_rejected',
                snapshot: expect.objectContaining({ name: 'Admitted by tag' }),
                successful: true,
            }),
        )
    })
})
