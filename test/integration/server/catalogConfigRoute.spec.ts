import { itemCategorySchema } from '@avatio/core/catalog'
import type { AppConfig } from '@avatio/core/contracts'
import { createError, type H3Event } from 'nitro/h3'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { ZodType } from 'zod'

import { readAppConfig } from '../../../server/utils/appConfig'
import { queryAdminCatalogItem } from '../../../server/utils/catalog/query'
import { executeAppBatch, type AppDatabase } from '../../../server/utils/database'
import { createTestDb, qAll, qOne } from '../../helpers/d1'

afterEach(() => {
    vi.resetModules()
    vi.unstubAllGlobals()
})

it('stores provider admission rules atomically without touching manual item overrides', async () => {
    const { sqlite, db } = createTestDb()
    let input: unknown = {
        providerAdmissionRules: [
            {
                providerKey: 'booth',
                facetKey: 'category',
                valueKey: '208',
                label: 'ignored',
                decision: 'deny',
            },
            {
                providerKey: 'booth',
                facetKey: 'tag',
                valueKey: 'VRChat',
                label: 'VRChat',
                decision: 'allow',
            },
        ],
    }
    const provider = {
        key: 'booth',
        admission: {
            match: 'any' as const,
            facets: [
                { key: 'category', discovery: 'observed' as const },
                { key: 'tag', discovery: 'configured-only' as const },
            ],
        },
        normalizeAdmissionValue: (facetKey: string, value: string) => ({
            facetKey,
            valueKey: value.toLowerCase(),
            label: value,
        }),
    }
    for (const [k, v] of Object.entries({
        promiseEventHandler: (h: unknown) => h,
        requireUserSession: vi.fn(),
        validateBody: async (s: ZodType) => s.parse(input),
        executeAppBatch,
        createError,
        readAppConfig,
        getCatalogProviderRegistry: async () => ({
            get: (k: string) => (k === 'booth' ? provider : null),
            values: () => [provider],
        }),
        getMaintenanceFlag: async () => false,
    }))
        vi.stubGlobal(k, v)
    try {
        sqlite.exec(
            "INSERT INTO catalog_items (id, category_override, category_override_origin) VALUES ('catalog', 'texture', 'manual')",
        )
        const route = (await import('../../../layers/admin/server/api/admin/config/index.put'))
            .default as unknown as (c: { db: AppDatabase; event: H3Event }) => Promise<AppConfig>
        const ctx = { db, event: { context: { cloudflare: { env: {} } } } as unknown as H3Event }
        const saved = await route(ctx)
        expect(
            saved.providerAdmissions[0]?.facets
                .find(({ key }) => key === 'category')
                ?.options.find(({ valueKey }) => valueKey === '208'),
        ).toMatchObject({ decision: 'deny' })

        input = {
            providerAdmissionRules: [
                {
                    providerKey: 'booth',
                    facetKey: 'tag',
                    valueKey: 'New Tag',
                    label: 'New Tag',
                    decision: 'allow',
                },
            ],
        }
        await route(ctx)
        expect(
            qAll(
                sqlite,
                'SELECT provider_key, facet_key, value_key, decision FROM provider_admission_rules',
            ),
        ).toEqual([
            { provider_key: 'booth', facet_key: 'tag', value_key: 'new tag', decision: 'allow' },
        ])
        expect(
            qOne(
                sqlite,
                "SELECT category_override, category_override_origin FROM catalog_items WHERE id = 'catalog'",
            ),
        ).toEqual({ category_override: 'texture', category_override_origin: 'manual' })

        input = {
            providerAdmissionRules: [
                {
                    providerKey: 'booth',
                    facetKey: 'category',
                    valueKey: '999',
                    label: 'Unknown',
                    decision: 'allow',
                },
            ],
        }
        await expect(route(ctx)).rejects.toMatchObject({ statusCode: 400 })
        expect(qAll(sqlite, 'SELECT value_key FROM provider_admission_rules')).toEqual([
            { value_key: 'new tag' },
        ])
    } finally {
        sqlite.close()
    }
})

it('sets and clears one manual item category override', async () => {
    const { sqlite, db } = createTestDb()
    let input: unknown = { categoryOverride: 'hair' }
    for (const [k, v] of Object.entries({
        promiseEventHandler: (h: unknown) => h,
        requireUserSession: vi.fn(),
        validateParams: async (s: ZodType) => s.parse({ id: 'catalog' }),
        validateBody: async (s: ZodType) => s.parse(input),
        itemCategorySchema,
        queryAdminCatalogItem,
        invalidateCacheResources: vi.fn(),
        EDGE_CACHE_TAGS: { items: 'items' },
    }))
        vi.stubGlobal(k, v)
    try {
        sqlite.exec("INSERT INTO catalog_items (id) VALUES ('catalog')")
        const route = (await import('../../../layers/admin/server/api/admin/items/[...id].patch'))
            .default as unknown as (c: {
            db: AppDatabase
            event: H3Event
        }) => Promise<AdminCatalogItemView>
        const ctx = { db, event: {} as H3Event }
        await expect(route(ctx)).resolves.toMatchObject({ manualCategoryOverride: 'hair' })
        input = { categoryOverride: null }
        await expect(route(ctx)).resolves.toMatchObject({
            category: 'other',
            manualCategoryOverride: null,
        })
    } finally {
        sqlite.close()
    }
})
