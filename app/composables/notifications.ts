import type { Notification } from '#imports'

type AuthClient = NonNullable<ReturnType<typeof useAuthClient>>
type ClientNotificationItem = NonNullable<
    ReturnType<AuthClient['useNotifications']>['value']['data']
>['notifications'][number]

const notificationTypeSet = new Set<string>(notificationTypes)

const isNotificationType = (value: string): value is NotificationType =>
    notificationTypeSet.has(value)

const isNotificationPayload = (value: unknown): value is NotificationPayload =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const toDate = (value: Date | string) => (value instanceof Date ? value : new Date(value))

const toNullableDate = (value: Date | string | null | undefined) =>
    value == null ? null : toDate(value)

const normalizeNotification = (item: ClientNotificationItem): Notification | null => {
    if (!isNotificationType(item.type)) return null
    return {
        id: item.id,
        createdAt: toDate(item.createdAt),
        type: item.type,
        title: item.title,
        body: item.body ?? null,
        readAt: toNullableDate(item.readAt),
        archivedAt: toNullableDate(item.archivedAt),
        payload: isNotificationPayload(item.payload) ? item.payload : {},
        actionUrl: typeof item.actionUrl === 'string' ? item.actionUrl : null,
        banner: item.banner === true,
    }
}

export const useNotifications = () => {
    useUserSession()
    const client = useAuthClient()
    const listState = client?.useNotifications() ?? null
    const countState = client?.useUnreadNotificationCount() ?? null

    const all = computed<Notification[]>(() => {
        const items = listState?.value.data?.notifications
        if (!items) return []
        return items
            .map((item) => normalizeNotification(item))
            .filter((item): item is Notification => item !== null)
    })

    const unreadCount = computed(() => countState?.value.data?.count ?? 0)
    const status = computed<'pending' | 'success' | 'error'>(() => {
        if (listState?.value.error) return 'error'
        if (listState?.value.isPending && !listState.value.data) return 'pending'
        return 'success'
    })

    const setRead = async (id: string, read: boolean) => {
        if (!client) throw new Error('Notifications can only be updated in the browser.')
        try {
            const result = await client.notification.setRead({ id, read })
            if (result.error)
                throw new Error(result.error.message || 'Failed to update notification.')
        } catch (error) {
            console.error(`Error marking notification as ${read ? 'read' : 'unread'}:`, error)
            throw error
        }
    }

    return {
        all,
        unread: computed(() => all.value.filter((n) => !n.readAt)),
        unreadCount,
        status,
        markAsRead: (id: string) => setRead(id, true),
        markAsUnread: (id: string) => setRead(id, false),
    }
}
