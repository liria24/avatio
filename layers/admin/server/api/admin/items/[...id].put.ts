import { catalogItems } from '@@/database/schema'
import { eq } from 'drizzle-orm'
import { z } from 'zod'

export default adminEventHandler(async ({ event, session, db }) => {
    const [{ id }, { displayNameOverride }] = await Promise.all([
        validateParams(z.object({ id: z.string().min(1) })),
        validateBody(z.object({ displayNameOverride: z.string().max(200).nullable() }), {
            sanitize: true,
        }),
    ])
    const [item] = await db
        .update(catalogItems)
        .set({ displayNameOverride })
        .where(eq(catalogItems.id, id))
        .returning({ id: catalogItems.id })
    if (!item) throw serverError.notFound()
    await createAuditLog(db, {
        userId: session.user.id,
        action: 'item_update',
        targetType: 'item',
        targetId: id,
        details: JSON.stringify({ displayNameOverride }),
    })
    await invalidateCacheResources(
        event,
        { items: [id], collections: [EDGE_CACHE_TAGS.items] },
        'admin item name update',
    )
    return queryCatalogItem(db, id)
})
