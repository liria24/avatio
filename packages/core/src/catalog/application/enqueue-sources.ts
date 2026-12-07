import type { ItemSourceId } from '../domain/catalog'
import type { CatalogRepository, CatalogSyncQueue, SourceLease } from '../ports'

export interface EnqueueDueSourcesInput {
    sourceIds: readonly ItemSourceId[]
    repository: CatalogRepository
    queue: CatalogSyncQueue
    now?: Date
    leaseDurationMs?: number
}

export interface EnqueueDueSourcesResult {
    claimed: SourceLease[]
    enqueued: ItemSourceId[]
    failed: ItemSourceId[]
}

export const enqueueDueCatalogSources = async ({
    sourceIds,
    repository,
    queue,
    now = new Date(),
    leaseDurationMs = 30 * 60 * 1000,
}: EnqueueDueSourcesInput): Promise<EnqueueDueSourcesResult> => {
    const uniqueSourceIds = [...new Set(sourceIds)]
    const leaseUntil = new Date(now.getTime() + leaseDurationMs)
    const claimed = (
        await Promise.all(
            uniqueSourceIds.map((sourceId) => repository.claimDueSource(sourceId, now, leaseUntil)),
        )
    ).filter((lease): lease is SourceLease => lease !== null)

    if (!claimed.length) return { claimed: [], enqueued: [], failed: [] }

    const messages = claimed.map((lease) => ({
        version: 2 as const,
        type: 'catalog.sync-source' as const,
        sourceId: lease.sourceId,
        leaseToken: lease.token,
    }))

    if (queue.enqueueBatch) {
        try {
            await queue.enqueueBatch(messages)
            return { claimed, enqueued: claimed.map((lease) => lease.sourceId), failed: [] }
        } catch {
            await Promise.all(claimed.map((lease) => repository.releaseSourceLease(lease)))
            return { claimed, enqueued: [], failed: claimed.map((lease) => lease.sourceId) }
        }
    }

    const enqueued: ItemSourceId[] = []
    const failed: ItemSourceId[] = []
    for (let i = 0; i < claimed.length; i += 1) {
        const lease = claimed[i]!
        try {
            await queue.enqueue(messages[i]!)
            enqueued.push(lease.sourceId)
        } catch {
            failed.push(lease.sourceId)
            await repository.releaseSourceLease(lease)
        }
    }
    return { claimed, enqueued, failed }
}

export interface ForceEnqueueCatalogSourcesInput {
    sourceIds: readonly ItemSourceId[]
    repository: CatalogRepository
    queue: CatalogSyncQueue
    now?: Date
}

export interface ForceEnqueueCatalogSourcesResult extends EnqueueDueSourcesResult {
    notFound: ItemSourceId[]
}

export const forceEnqueueCatalogSources = async ({
    sourceIds,
    repository,
    queue,
    now = new Date(),
}: ForceEnqueueCatalogSourcesInput): Promise<ForceEnqueueCatalogSourcesResult> => {
    const scheduled: ItemSourceId[] = []
    const notFound: ItemSourceId[] = []

    for (const sourceId of new Set(sourceIds)) {
        if (await repository.scheduleSourceCheck(sourceId, now)) scheduled.push(sourceId)
        else notFound.push(sourceId)
    }

    return {
        ...(await enqueueDueCatalogSources({ sourceIds: scheduled, repository, queue, now })),
        notFound,
    }
}
