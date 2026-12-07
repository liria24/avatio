export const useNotifications = createSharedComposable(() => {
    const { loggedIn } = useUserSession()
    const localePath = useLocalePath()
    const { data, status, refresh } = useFetch('/api/notifications', {
        key: 'notifications',
        dedupe: 'defer',
        immediate: loggedIn.value,
        default: () => ({ data: [], unread: 0 }),
        getCachedData: (key, n, ctx) =>
            ctx.cause !== 'refresh:manual' ? n.payload.data[key] : n.static.data[key],
    })
    const all = computed(() => data.value.data)
    const setRead = async (id: string, read: boolean) => {
        try {
            await $fetch(`/api/notifications/${read ? 'read' : 'unread'}`, {
                method: 'POST',
                body: { id },
            })
            await refresh()
        } catch (error) {
            console.error(`Error marking notification as ${read ? 'read' : 'unread'}:`, error)
            throw error
        }
    }
    const markAsRead = (id: string) => setRead(id, true)
    return {
        all,
        unread: computed(() => all.value.filter((n) => !n.readAt)),
        unreadCount: computed(() => data.value.unread),
        status,
        markAsRead,
        markAsUnread: (id: string) => setRead(id, false),
        open: (id: string, actionUrl: string | null) => {
            void markAsRead(id)
            if (actionUrl) void navigateTo(localePath({ path: actionUrl }))
        },
    }
})
