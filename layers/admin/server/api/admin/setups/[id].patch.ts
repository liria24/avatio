import { setups } from '@@/database/schema'
import { eq } from 'drizzle-orm'
import { z } from 'zod'

const params = z.object({ id: z.string() })
const body = z.object({
    hide: z.union([z.boolean(), z.stringbool()]).optional(),
    hideReason: z.string().optional(),
})

export default adminEventHandler(async ({ event, db }) => {
    const [{ id }, { hide, hideReason }] = await Promise.all([
        validateParams(params),
        validateBody(body),
    ])
    if (hide !== undefined)
        await db
            .update(setups)
            .set({ hidAt: hide ? new Date() : null, hidReason: hide ? hideReason || null : null })
            .where(eq(setups.id, id))
    await invalidateCacheResources(
        event,
        { setups: [id], collections: [EDGE_CACHE_TAGS.popularAvatars, EDGE_CACHE_TAGS.setups] },
        'admin setup visibility update',
    )
    return null
})
