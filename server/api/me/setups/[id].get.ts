import { bookmarks } from '@@/database/schema'
import { enqueueDueCatalogSources } from '@avatio/core/catalog'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

const params = z.object({ id: z.string() })

export default authedSessionEventHandler(
    async ({ event, session, db }) => {
        const { id } = await validateParams(params)
        const [includeItemPoints, bookmarkRows] = await Promise.all([
            canUseSetupItemPoints(event, session.user),
            db
                .select({ id: bookmarks.id })
                .from(bookmarks)
                .where(and(eq(bookmarks.userId, session.user.id), eq(bookmarks.setupId, id)))
                .limit(1),
        ])
        const result = await querySetupProjection(
            db,
            id,
            { userId: session.user.id, role: session.user.role },
            includeItemPoints,
        )
        if (!result) throw serverError.notFound()

        applyNoStoreCache(event)
        const queue = getCatalogSyncQueue()
        if (queue && result.sourceIds.length)
            runAfterResponse(
                enqueueDueCatalogSources({
                    sourceIds: result.sourceIds,
                    repository: getCatalogRepository(),
                    queue,
                }),
            )
        return { ...result.setup, bookmarked: bookmarkRows.length > 0 }
    },
    { rejectBannedUser: false, requireLegalAgreement: false },
)
