import { toCloudflareCacheTags } from '@avatio/cloudflare'
import { matchSetupPath } from '@avatio/core/setups'
import { derivePageRoutePolicy } from '@avatio/nuxt/build/routes'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const routes = derivePageRoutePolicy(
    ['/admin', '/api', '/settings', '/setup/compose', '/setup/:id', '/:id'].map((path) => ({
        path,
    })),
    ['ja', 'en'],
)

beforeEach(() => {
    vi.stubGlobal('logger', () => ({ error: vi.fn() }))
    vi.stubGlobal('runAfterResponse', (p: Promise<unknown>) => void p)
    vi.stubGlobal('getSetupIdFromPath', (path: string) =>
        matchSetupPath(
            path,
            { isReserved: (id) => routes.rootPaths.includes(id.toLowerCase()) },
            ['ja', 'en'],
            new Set(routes.staticPaths),
        ),
    )
})
afterEach(() => {
    vi.resetModules()
    vi.unstubAllGlobals()
})

describe('edge cache policy and purge', () => {
    it.each(['/Abc_123-', '/en/Abc_123-', '/ja/Abc_123-', '/setup/admin', '/en/setup/admin'])(
        'caches canonical Setup documents at %s',
        async (path) => {
            const { getDocumentCacheHeaders } = await import('../../../server/utils/edgeCache')
            expect(getDocumentCacheHeaders(path, 200)).toMatchObject({
                'Cache-Control': 'public, max-age=60',
                'Cache-Tag': `setup:${path.endsWith('admin') ? 'admin' : 'Abc_123-'}`,
            })
        },
    )

    it.each([
        '/admin',
        '/api',
        '/en/admin',
        '/en/api',
        '/en/setup/compose',
        '/setup/%63ompose',
        '/settings',
    ])('does not cache reserved/private route %s', async (path) => {
        const { getDocumentCacheHeaders, NO_STORE_CACHE_CONTROL } =
            await import('../../../server/utils/edgeCache')
        expect(getDocumentCacheHeaders(path, 200)).toEqual({
            'Cache-Control': NO_STORE_CACHE_CONTROL,
        })
    })

    it('varies public documents on cookies, treats only Better Auth cookies as private, formats tags, and retries purges', async () => {
        const cache = await import('../../../server/utils/edgeCache')
        const { createCacheInvalidator } = await import('../../../server/utils/infrastructure')

        expect(cache.EDGE_CACHE_CONTROL).toContain('max-age=900')
        expect(cache.getDocumentCacheHeaders('/en/setup/Abc_123-', 200)).toEqual({
            'Cache-Control': 'public, max-age=60',
            'Cloudflare-CDN-Cache-Control': cache.EDGE_CACHE_CONTROL,
            'Cache-Tag': 'setup:Abc_123-',
            Vary: 'Cookie',
        })
        expect(cache.getDocumentCacheHeaders('/setup/Abc_123-', 404)).toEqual({
            'Cache-Control': cache.NO_STORE_CACHE_CONTROL,
        })

        for (const cookie of [
            'better-auth.session_token=t',
            '__Secure-better-auth.session_token=t',
            'better-auth-session-token=t',
        ])
            expect(cache.getDocumentCacheHeaders('/@alice', 200, cookie)).toEqual({
                'Cache-Control': cache.NO_STORE_CACHE_CONTROL,
            })
        for (const cookie of [
            'i18n_redirected=ja',
            'theme=dark; better-auth.session_token-extra=t',
            'unrelated-better-auth=v',
        ])
            expect(cache.getDocumentCacheHeaders('/@alice', 200, cookie)).toMatchObject({
                'Cloudflare-CDN-Cache-Control': expect.stringContaining('public'),
                Vary: 'Cookie',
            })

        expect(cache.getPublicDocumentCacheTags('/')).toEqual([
            cache.EDGE_CACHE_TAGS.changelogs,
            cache.EDGE_CACHE_TAGS.setups,
        ])
        expect(cache.getPublicDocumentCacheTags('/ja/search')).toEqual([
            cache.EDGE_CACHE_TAGS.popularAvatars,
            cache.EDGE_CACHE_TAGS.setups,
        ])
        expect(cache.getPublicDocumentCacheTags('/setup/compose')).toBeUndefined()
        expect(cache.getPublicEdgeCacheHeaders(['setups', '日本語', 'setup:abc'])).toMatchObject({
            'Cache-Tag': 'setups,setup:abc',
        })
        expect(
            cache.getPublicEdgeCacheHeaders([
                'setup:AbCd1234',
                cache.getCatalogItemCacheTag('item-1'),
            ]),
        ).toMatchObject({
            'Cache-Control': 'public, max-age=60',
            'Cache-Tag': 'setup:AbCd1234,item:item-1',
        })
        expect(
            toCloudflareCacheTags({
                items: ['item-1'],
                setups: ['setup-1'],
                users: ['user-1'],
                collections: ['catalog'],
            }),
        ).toEqual(['item:item-1', 'setup:setup-1', 'user:user-1', 'catalog'])

        const purge = vi.fn().mockResolvedValue({ success: true, errors: [] })
        await createCacheInvalidator({ purge, invalidate: vi.fn() }).invalidate({
            collections: ['setups', 'setups'],
            setups: ['abc'],
        })
        expect(purge).toHaveBeenCalledWith({ tags: ['setup:abc', 'setups'] })

        purge.mockClear()
        await createCacheInvalidator({ purge, invalidate: vi.fn() }).invalidate({
            collections: ['setups'],
            setups: Array.from({ length: 30 }, (_, i) => `s-${i}`),
        })
        expect(purge).toHaveBeenCalledTimes(2)
        expect(purge.mock.calls[0]?.[0]?.tags).toHaveLength(25)
        expect(purge.mock.calls[0]?.[0]?.tags[0]).toBe('setups')
        expect(purge.mock.calls[1]?.[0]?.tags).toHaveLength(6)

        const retryPurge = vi
            .fn()
            .mockRejectedValueOnce(new Error('temporary cache failure'))
            .mockResolvedValue({ success: true, errors: [] })
        await cache.invalidateCacheResources(
            { context: { cloudflare: { context: { cache: { purge: retryPurge } } } } } as never,
            { collections: ['setups'] },
            'test retry',
        )
        await vi.waitFor(() => expect(retryPurge).toHaveBeenCalledTimes(2))
    })
})
