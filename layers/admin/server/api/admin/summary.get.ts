import { catalogItems, feedbacks, itemReports, setupReports, userReports } from '@@/database/schema'
import { count, eq } from 'drizzle-orm'

export default adminEventHandler(async ({ db }) => {
    const [fb, items, ir, sr, ur] = await Promise.all([
        db.select({ count: count() }).from(feedbacks).where(eq(feedbacks.isClosed, false)),
        db.select({ count: count() }).from(catalogItems),
        db.select({ count: count() }).from(itemReports).where(eq(itemReports.isResolved, false)),
        db.select({ count: count() }).from(setupReports).where(eq(setupReports.isResolved, false)),
        db.select({ count: count() }).from(userReports).where(eq(userReports.isResolved, false)),
    ])
    return {
        feedbackOpenCount: fb[0]?.count ?? 0,
        itemCount: items[0]?.count ?? 0,
        reportOpenCount: (ir[0]?.count ?? 0) + (sr[0]?.count ?? 0) + (ur[0]?.count ?? 0),
    }
})
