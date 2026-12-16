import { CatalogProviderRegistry, type CatalogProvider } from '@avatio/core/catalog'
import {
    BoothCatalogProvider,
    GithubCatalogProvider,
    type ProviderHttpClient,
    type ProviderHttpResponse,
} from '@avatio/nuxt/runtime/server/catalog/providers'
import { describe, expect, it } from 'vite-plus/test'

const res = <T>(status: number, data: T | null): ProviderHttpResponse<T> => ({
    status,
    ok: status >= 200 && status < 300,
    data,
})
const httpOf = (
    fn: (url: string) => Promise<ProviderHttpResponse<unknown>>,
): ProviderHttpClient => ({ get: fn as ProviderHttpClient['get'] })
const resolvePublisherSource = async (s: { providerKey: string; externalId: string }) =>
    `${s.providerKey}:${s.externalId}`

const boothItem = {
    id: '12345',
    url: 'https://booth.pm/items/12345',
    name: 'Avatar',
    description: 'Description',
    price: '1200 JPY',
    wish_lists_count: 12,
    is_adult: false,
    category: { id: 208, name: '3D Characters' },
    images: [{ original: 'https://example.com/item.png' }],
    shop: {
        subdomain: 'creator',
        name: 'Creator',
        thumbnail_url: 'https://example.com/shop.png',
        url: 'https://creator.booth.pm/',
        verified: true,
    },
    tags: [{ name: 'VRChat', url: 'https://booth.pm/tags/VRChat' }],
    variations: [{ status: 'free_download' }],
}
const boothRef = {
    providerKey: 'booth',
    externalId: '12345',
    canonicalUrl: 'https://booth.pm/items/12345',
}
const mkBooth = (
    fn: (url: string) => Promise<ProviderHttpResponse<unknown>>,
    proxyBaseUrl: string | null = 'https://proxy.example/',
) =>
    new BoothCatalogProvider({
        proxyBaseUrl: proxyBaseUrl ?? undefined,
        categoryMap: { '208': 'avatar' },
        http: httpOf(fn),
        resolvePublisherSource,
    })

describe('BOOTH CatalogProvider', () => {
    it.each([
        'https://booth.pm/items/12345',
        'https://booth.pm/ja/items/12345',
        'https://creator.booth.pm/items/12345',
    ])('matches and canonicalizes %s', (value) => {
        const p = mkBooth(async () => res(200, boothItem))
        expect(p.matchUrl(new URL(value))).toEqual(boothRef)
        expect(p.matchUrl(new URL('https://evilbooth.pm/items/12345'))).toBeNull()
    })

    it.each(['12345', 12345])(
        'normalizes snapshot with ID %s via proxy and extracts admission signals',
        async (id) => {
            const p = mkBooth(
                async (url) => (
                    expect(url).toBe('https://proxy.example/api/12345'),
                    res(200, { ...boothItem, id })
                ),
                'https://proxy.example/api',
            )
            const result = await p.fetch(boothRef)
            expect(result.status).toBe('available')
            if (result.status !== 'available') return
            expect(result.snapshot).toMatchObject({
                reference: { externalId: '12345' },
                category: { rawKey: '208', rawLabel: '3D Characters', mappedCategory: 'avatar' },
                price: 'FREE',
                publisherSourceId: 'booth:creator',
            })
            expect(p.getAdmissionSignals(result.snapshot)).toEqual([
                { facetKey: 'category', valueKey: '208', label: '3D Characters' },
                { facetKey: 'tag', valueKey: 'vrchat', label: 'VRChat' },
            ])
        },
    )

    it('reads BOOTH directly without proxy and maps HTTP statuses', async () => {
        const direct = mkBooth(
            async (url) => (
                expect(url).toBe('https://booth.pm/ja/items/12345.json'),
                res(200, boothItem)
            ),
            null,
        )
        expect((await direct.fetch(boothRef)).status).toBe('available')
        for (const [status, expectedStatus, expectedErrorKind] of [
            [404, 'withdrawn', 'provider-not-found'],
            [410, 'withdrawn', 'provider-gone'],
            [500, 'transient_error', 'provider-http-500'],
        ] as const) {
            const r = await mkBooth(async () => res(status, null)).fetch(boothRef)
            expect(r.status).toBe(expectedStatus)
            if (r.status !== 'available') expect(r.errorKind).toBe(expectedErrorKind)
        }
    })
})

describe('GitHub CatalogProvider & CatalogProviderRegistry', () => {
    const ref = {
        providerKey: 'github',
        externalId: 'owner/repository',
        canonicalUrl: 'https://github.com/owner/repository',
    }
    const mkGh = (fn: (url: string) => Promise<ProviderHttpResponse<unknown>>) =>
        new GithubCatalogProvider({ http: httpOf(fn), resolvePublisherSource })

    it('matches URLs, refreshes aliases, maps HTTP errors, and keeps auxiliary data non-authoritative', async () => {
        const requested: string[] = []
        const p = mkGh(async (url) => (requested.push(url), res(404, null)))
        expect([
            p.matchUrl(new URL('https://github.com/owner/repository/')),
            p.matchUrl(new URL('https://github.com/owner')),
            p.matchUrl(new URL('https://github.com.evil.test/owner/repository')),
        ]).toEqual([ref, null, null])
        await p.fetch({ ...ref, canonicalUrl: 'https://github.com/new-owner/renamed' })
        expect(requested).toEqual(['https://ungh.cc/repos/new-owner/renamed'])
        for (const [status, expected] of [
            [404, 'withdrawn'],
            [410, 'withdrawn'],
            [500, 'transient_error'],
        ] as const)
            expect((await mkGh(async () => res(status, null)).fetch(ref)).status).toBe(expected)
        expect(
            (await mkGh(async () => Promise.reject(new Error('network'))).fetch(ref)).status,
        ).toBe('transient_error')
        expect((await mkGh(async () => res(200, null)).fetch(ref)).status).toBe('transient_error')
        const result = await mkGh(async (url) => {
            if (url.endsWith('/contributors')) throw new Error('optional failed')
            if (url.endsWith('/releases/latest')) return res(404, null)
            if (url.endsWith('/readme')) return res(200, { markdown: '# Readme' })
            return res(200, {
                repo: {
                    name: 'repository',
                    repo: 'owner/repository',
                    description: 'Desc',
                    stars: 50,
                    forks: 5,
                },
            })
        }).fetch(ref)
        expect(result.status).toBe('available')
        if (result.status !== 'available') return
        expect(result.snapshot.popularityCount).toBe(50)
        expect(result.snapshot.metadata).toMatchObject({
            forks: 5,
            readme: '# Readme',
            contributors: [],
        })
    })

    it('looks up registered providers and rejects duplicate keys', () => {
        const future: CatalogProvider = {
            key: 'future',
            matchUrl: (url) =>
                url.hostname === 'catalog.example'
                    ? {
                          providerKey: 'future',
                          externalId: url.pathname.slice(1),
                          canonicalUrl: url.href,
                      }
                    : null,
            fetch: async () => ({ status: 'transient_error', errorKind: 'not-implemented' }),
        }
        const registry = new CatalogProviderRegistry([future])
        expect([registry.get('future'), registry.get('missing'), registry.values()]).toEqual([
            future,
            null,
            [future],
        ])
        expect(() => new CatalogProviderRegistry([future, future])).toThrow('unique')
    })
})
