import { notifications } from '@@/database/schema'
import type { Notification } from '@@/shared/types/database'
import { and, eq, isNull } from 'drizzle-orm'
import { EmptyFilter } from 'drizzle-orm/relations'
import { z } from 'zod'

const statusEnum = z.enum(['read', 'unread'])
const query = z.object({
    status: z
        .union([statusEnum, z.array(statusEnum)])
        .transform((v) => (Array.isArray(v) ? v : [v]))
        .optional()
        .default(['unread', 'read']),
})

export default authedSessionEventHandler<{ data: Notification[]; unread: number }>(
    async ({ session, db }) => {
        const { status } = await validateQuery(query)
        const userId = session!.user.id
        const hasRead = status.includes('read')
        const hasUnread = status.includes('unread')

        const [unreadCount, data] = await Promise.all([
            db.$count(
                notifications,
                and(eq(notifications.userId, userId), isNull(notifications.readAt)),
            ),
            db.query.notifications.findMany({
                limit: 50,
                orderBy: { createdAt: 'desc' },
                where: {
                    userId: { eq: userId },
                    readAt:
                        hasRead && !hasUnread
                            ? { isNotNull: true }
                            : !hasRead && hasUnread
                              ? { isNull: true }
                              : EmptyFilter,
                    id: !hasRead && !hasUnread ? { isNull: true } : EmptyFilter,
                },
                columns: {
                    id: true,
                    createdAt: true,
                    type: true,
                    readAt: true,
                    payload: true,
                    actionUrl: true,
                    banner: true,
                },
            }),
        ])
        return { data, unread: Number(unreadCount) }
    },
    { rejectBannedUser: false, requireLegalAgreement: false },
)
