import { isCurrentNotification } from 'better-notif/client'

import type { Notification } from '#imports'

export const useNotifications = () => {
    useUserSession()
    const client = useAuthClient()
    const listState = client?.useNotifications() ?? null
    const countState = client?.useUnreadNotificationCount() ?? null

    const all = computed<Notification[]>(
        () => listState?.value.data?.notifications.filter(isCurrentNotification) ?? [],
    )
    const status = computed<'pending' | 'success' | 'error'>(() => {
        if (listState?.value.error) return 'error'
        if (listState?.value.isPending && !listState.value.data) return 'pending'
        return 'success'
    })

    const setRead = async (id: string, read: boolean) => {
        try {
            await callAuth(
                client,
                (c) => c.notification.setRead({ id, read }),
                'Failed to update notification.',
            )
        } catch (error) {
            console.error(`Error marking notification as ${read ? 'read' : 'unread'}:`, error)
            throw error
        }
    }

    return {
        all,
        unread: computed(() => all.value.filter((n) => !n.readAt)),
        unreadCount: computed(() => countState?.value.data?.count ?? 0),
        status,
        markAsRead: (id: string) => setRead(id, true),
        markAsUnread: (id: string) => setRead(id, false),
    }
}
