import { CloudflareCatalogSyncQueue, SQLiteCatalogRepository } from '@avatio/cloudflare'
import {
    CatalogProviderRegistry,
    enqueueDueCatalogSources,
    syncCatalogSource,
    type CatalogSyncQueue,
} from '@avatio/core/catalog'
import {
    BoothCatalogProvider,
    GithubCatalogProvider,
    type ResolvePublisherSource,
} from '@avatio/nuxt/runtime/server/catalog/providers'
import type { Queue } from '@cloudflare/workers-types'
import { inArray } from 'drizzle-orm'
import { itemSources } from '~~/database/schema'

const CATALOG_ITEM_ID_CHUNK_SIZE = 90

export const getCatalogRepository = () => {
    const db = useDB()
    return new SQLiteCatalogRepository(db, (queries) => executeAppBatch(db, queries))
}

export const getCatalogProviderRegistry = async (options?: {
    resolvePublisherSource?: ResolvePublisherSource
}) => {
    const resolvePublisherSource: ResolvePublisherSource =
        options?.resolvePublisherSource ??
        (async (snapshot) => (await getPublisherRepository().upsertSource(snapshot)).id)
    return new CatalogProviderRegistry([
        new BoothCatalogProvider({
            proxyBaseUrl: getRuntimeEnvString('BOOTH_PROXY_URL'),
            categoryMap: BOOTH_CATEGORY_MAP,
            http: providerHttpClient,
            resolvePublisherSource,
        }),
        new GithubCatalogProvider({ http: providerHttpClient, resolvePublisherSource }),
    ])
}

export const getCatalogSyncQueue = (): CatalogSyncQueue | null => {
    if (import.meta.dev)
        return {
            async enqueue({ sourceId, leaseToken }) {
                await syncCatalogSource({
                    sourceId,
                    leaseToken,
                    repository: getCatalogRepository(),
                    providers: await getCatalogProviderRegistry(),
                    cacheInvalidator: createCacheInvalidator(),
                })
            },
        }
    const queue = getRuntimeEnv().ITEM_REVALIDATION_QUEUE as Queue | undefined
    return queue ? new CloudflareCatalogSyncQueue(queue) : null
}

export const enqueueReferencedCatalogSources = async (catalogItemIds: readonly string[]) => {
    const queue = getCatalogSyncQueue()
    const uniqueItemIds = [...new Set(catalogItemIds)]
    if (!queue || !uniqueItemIds.length) return null
    const db = useDB()
    const sourceIds: string[] = []
    for (let i = 0; i < uniqueItemIds.length; i += CATALOG_ITEM_ID_CHUNK_SIZE) {
        const chunk = uniqueItemIds.slice(i, i + CATALOG_ITEM_ID_CHUNK_SIZE)
        const rows = await db
            .select({ id: itemSources.id })
            .from(itemSources)
            .where(inArray(itemSources.itemId, chunk))
        for (const row of rows) sourceIds.push(row.id)
    }
    return enqueueDueCatalogSources({
        sourceIds,
        repository: getCatalogRepository(),
        queue,
    })
}
