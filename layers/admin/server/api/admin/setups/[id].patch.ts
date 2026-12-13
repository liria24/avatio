import { setups } from '@@/database/schema'
import { eq } from 'drizzle-orm'
import { z } from 'zod'

const params = z.object({ id: z.string() })
const body = z.object({
    hide: z.union([z.boolean(), z.stringbool()]).optional(),
    hideReason: z.string().optional(),
})

export default adminEventHandler(async ({ event, session, db }) => {
    const [{ id }, { hide, hideReason }] = await Promise.all([
        validateParams(params),
        validateBody(body),
    ])
    if (hide !== undefined) {
        const [updated] = await db
            .update(setups)
            .set({ hidAt: hide ? new Date() : null, hidReason: hide ? hideReason || null : null })
            .where(eq(setups.id, id))
            .returning({ id: setups.id })
        if (!updated) throw serverError.notFound()
        await createAuditLog(db, {
            userId: session.user.id,
            action: hide ? 'setup_hide' : 'setup_unhide',
            targetType: 'setup',
            targetId: id,
            details: hide && hideReason ? hideReason : null,
        })
    }
    await invalidateCacheResources(
        event,
        { setups: [id], collections: [EDGE_CACHE_TAGS.popularAvatars, EDGE_CACHE_TAGS.setups] },
        'admin setup visibility update',
    )
    return null
})
