import { forceEnqueueCatalogSources } from '@avatio/core/catalog'
import { z } from 'zod'

const bodySchema = z.object({
    sourceIds: z.string().min(1).array().min(1).max(MAX_ITEMS_PER_SETUP),
})

export default adminEventHandler(async ({ session, db }) => {
    const { sourceIds } = await validateBody(bodySchema)
    const queue = getCatalogSyncQueue()
    if (!queue)
        throw createError({ statusCode: 503, message: 'Catalog sync queue is unavailable.' })
    const result = await forceEnqueueCatalogSources({
        sourceIds,
        repository: getCatalogRepository(),
        queue,
    })
    await createAuditLog(db, {
        userId: session.user.id,
        action: 'catalog_revalidate',
        targetType: 'item',
        details: JSON.stringify({ sourceCount: sourceIds.length }),
    })
    return result
})
