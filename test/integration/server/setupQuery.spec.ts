import { createError, type H3Event } from 'nitro/h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
    catalogItemRelations,
    projectCatalogItem,
    queryCatalogItems,
} from '../../../server/utils/catalog/query'
import type { AppDatabase } from '../../../server/utils/database'
import { projectSetupEntry, querySetupProjection } from '../../../server/utils/setups/query'
import { createTestDb, seedSqliteUsers } from '../../helpers/d1'

let ctx: ReturnType<typeof createTestDb>

beforeEach(() => {
    ctx = createTestDb()
    for (const [k, v] of Object.entries({
        createError,
        catalogItemRelations,
        projectCatalogItem,
        projectSetupEntry,
        withSetupImageUrls: async (images: unknown[]) => images,
        useServerFiles: () => ({ url: async (k: string) => k }),
        promiseEventHandler: (h: unknown) => h,
        sessionEventHandler: (h: unknown) => h,
        authedSessionEventHandler: (h: unknown) => h,
        applyPublicEdgeCache: vi.fn(),
        EDGE_CACHE_TAGS: { setups: 'setups' },
    }))
        vi.stubGlobal(k, v)
    seedSqliteUsers(ctx.sqlite, ['owner', 'other'])
    ctx.sqlite.exec(`
        INSERT INTO catalog_items (id, display_name_override, category_override) VALUES ('catalog', 'Curated', 'hair');
        INSERT INTO item_sources (id, item_id, provider_key, external_id, canonical_url, display_name, mapped_category, availability, sync_state, "primary")
        VALUES ('source', 'catalog', 'future-provider', 'external', 'https://example.com/external', 'Provider name', 'clothing', 'available', 'error', 1);
        INSERT INTO setups (id, user_id, name, public, hid_at) VALUES
            ('public', 'owner', 'Public', 1, NULL), ('private', 'owner', 'Private', 0, NULL), ('hidden', 'owner', 'Hidden', 1, 1);
        INSERT INTO setup_entries (id, setup_id, item_id, category_override, note, unsupported) VALUES
            ('entry', 'public', 'catalog', 'avatar', 'Keep this note', 1),
            ('private-entry', 'private', 'catalog', 'avatar', NULL, 0), ('hidden-entry', 'hidden', 'catalog', 'avatar', NULL, 0);
        INSERT INTO setup_entry_shapekeys (setup_entry_id, name, value) VALUES ('entry', 'Smile', 0.5);
        INSERT INTO bookmarks (user_id, setup_id) VALUES ('other', 'public'), ('other', 'private'), ('other', 'hidden');
        INSERT INTO setup_images (stable_id, setup_id, object_key, width, height, theme_colors)
        VALUES ('image-1', 'public', 'setups/public/image.png', 1200, 800, '["#123456"]');
    `)
})
afterEach(() => {
    ctx.sqlite.close()
    vi.unstubAllGlobals()
})

describe('provider-neutral Catalog and Setup queries', () => {
    it('preserves entry fields, category precedence, and withdrawn entry shapekeys', async () => {
        const result = await querySetupProjection(ctx.db, 'public')
        expect(result?.setup.entries[0]).toMatchObject({
            id: 'entry',
            category: 'avatar',
            note: 'Keep this note',
            unsupported: true,
            shapekeys: [{ name: 'Smile', value: 0.5 }],
            catalogItem: {
                id: 'catalog',
                name: 'Curated',
                category: 'hair',
                primarySource: {
                    providerKey: 'future-provider',
                    externalId: 'external',
                    availability: 'available',
                    syncState: 'error',
                },
            },
        })
        expect(result?.setup).not.toHaveProperty('items')
        expect([result?.catalogItemIds, result?.sourceIds, result?.setup.failedItemsCount]).toEqual(
            [['catalog'], ['source'], undefined],
        )
        ctx.sqlite.exec(
            'UPDATE setup_entries SET category_override = NULL; UPDATE catalog_items SET category_override = NULL',
        )
        expect((await querySetupProjection(ctx.db, 'public'))?.setup.entries[0]?.category).toBe(
            'clothing',
        )
        ctx.sqlite.exec("UPDATE item_sources SET availability = 'withdrawn'")
        const withdrawn = await querySetupProjection(ctx.db, 'public')
        expect(withdrawn?.setup.entries).toHaveLength(1)
        expect(withdrawn?.setup.entries[0]?.shapekeys).toEqual([{ name: 'Smile', value: 0.5 }])
        expect(withdrawn?.setup.failedItemsCount).toBe(1)
    })

    it.each(['private', 'hidden'])('restricts %s to the owner or an administrator', async (id) => {
        expect(await querySetupProjection(ctx.db, id)).toBeNull()
        expect(await querySetupProjection(ctx.db, id, { userId: 'other' })).toBeNull()
        expect(await querySetupProjection(ctx.db, id, { userId: 'owner' })).not.toBeNull()
        expect(
            await querySetupProjection(ctx.db, id, { userId: 'other', role: 'admin' }),
        ).not.toBeNull()
    })

    it('filters public avatar usage, catalog categories, and bookmarked visibility', async () => {
        expect(
            (await queryCatalogItems(ctx.db, { publicAvatars: true, limit: 10 })).data.map(
                (i) => i.id,
            ),
        ).toEqual(['catalog'])
        expect((await queryCatalogItems(ctx.db, { category: ['avatar'], limit: 10 })).data).toEqual(
            [],
        )
        expect(
            (await queryCatalogItems(ctx.db, { category: ['hair'], q: 'Provider', limit: 10 }))
                .data,
        ).toHaveLength(1)
        ctx.sqlite.exec('UPDATE setups SET public = 0')
        expect((await queryCatalogItems(ctx.db, { publicAvatars: true, limit: 10 })).data).toEqual(
            [],
        )
        expect(
            (await queryCatalogItems(ctx.db, { ownerId: 'owner', limit: 10 })).data,
        ).toHaveLength(1)
        ctx.sqlite.exec("UPDATE setups SET public = 1 WHERE id = 'public'")

        vi.stubGlobal('validateQuery', async () => ({
            page: 1,
            limit: 20,
            sort: 'desc',
            bookmarked: true,
        }))
        const route = (await import('../../../server/api/setups/index.get'))
            .default as unknown as (i: { db: AppDatabase; event: H3Event }) => Promise<{
            data: { id: string; images: unknown[]; avatar: unknown }[]
        }>
        const run = (session: { user: { id: string } } | null) => {
            vi.stubGlobal('getRequestSession', async () => session)
            return route({ db: ctx.db, event: {} as H3Event })
        }
        await expect(run(null)).rejects.toMatchObject({ statusCode: 401 })
        const result = await run({ user: { id: 'other' } })
        expect(result.data.map((s) => s.id)).toEqual(['public'])
        expect(result.data[0]?.avatar).toEqual({
            name: 'Curated',
            displayNameOverride: 'Curated',
            image: null,
        })
        expect(result.data[0]?.images).toEqual([
            {
                id: 1,
                stableId: 'image-1',
                position: 0,
                objectKey: 'setups/public/image.png',
                width: 1200,
                height: 800,
                themeColors: ['#123456'],
            },
        ])
        ctx.sqlite.exec(
            "INSERT INTO bookmarks (user_id, setup_id) VALUES ('owner', 'private'), ('owner', 'hidden')",
        )
        expect((await run({ user: { id: 'owner' } })).data.map((s) => s.id)).toEqual(['private'])
    })
})
