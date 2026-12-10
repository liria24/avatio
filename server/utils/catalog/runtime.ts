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
} from '@avatio/nuxt/runtime/server/catalog/providers'
import type { Queue } from '@cloudflare/workers-types'
import { inArray } from 'drizzle-orm'
import { itemSources } from '~~/database/schema'

export const getCatalogRepository = () => {
    const db = useDB()
    return new SQLiteCatalogRepository(db, (queries) => executeAppBatch(db, queries))
}

export const getCatalogProviderRegistry = async () => {
    const publisherRepository = getPublisherRepository()
    const resolvePublisherSource = async (
        snapshot: Parameters<typeof publisherRepository.upsertSource>[0],
    ) => (await publisherRepository.upsertSource(snapshot)).id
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
    if (!queue || !catalogItemIds.length) return null
    const sources = await useDB()
        .select({ id: itemSources.id })
        .from(itemSources)
        .where(inArray(itemSources.itemId, [...catalogItemIds]))
    return enqueueDueCatalogSources({
        sourceIds: sources.map((s) => s.id),
        repository: getCatalogRepository(),
        queue,
    })
}
