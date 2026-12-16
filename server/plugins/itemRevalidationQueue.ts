import { syncCatalogSource } from '@avatio/core/catalog'
import { catalogSyncMessageSchema } from '@avatio/core/contracts'

const log = logger('itemRevalidationQueue')
const QUEUE_CONCURRENCY = 4

export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook('cloudflare:queue', async ({ batch, context }) => {
        if (!batch.queue.startsWith('item-revalidation')) return
        const repository = getCatalogRepository()
        const providers = await getCatalogProviderRegistry()
        const cacheInvalidator = createCacheInvalidator(context.cache)
        const messages = [...batch.messages]
        let cursor = 0

        const worker = async () => {
            while (cursor < messages.length) {
                const message = messages[cursor++]!
                const parsed = catalogSyncMessageSchema.safeParse(message.body)
                if (!parsed.success) {
                    log.warn('Acking malformed catalog synchronization queue message')
                    message.ack()
                    continue
                }
                try {
                    const result = await syncCatalogSource({
                        sourceId: parsed.data.sourceId,
                        leaseToken: parsed.data.leaseToken,
                        repository,
                        providers,
                        cacheInvalidator,
                    })
                    if (result.cacheInvalidationFailed)
                        log.warn(
                            `Catalog source ${parsed.data.sourceId} synced; cache purge failed`,
                        )
                    message.ack()
                } catch (error) {
                    log.error('Failed to revalidate item from queue:', error)
                    message.retry()
                }
            }
        }
        await Promise.all(
            Array.from({ length: Math.min(QUEUE_CONCURRENCY, messages.length) }, worker),
        )
    })
})
