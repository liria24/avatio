export const useNotifications = () => {
    const { user } = useUserSession()
    const userId = computed(() => user.value?.id ?? null)
    const syncedUserId = useState<string | null>('notifications:synced-user-id', () => userId.value)
    const { data, status, refresh, clear } = useFetch('/api/notifications', {
        key: computed(() => `notifications:${userId.value ?? 'anon'}`),
        dedupe: 'defer',
        immediate: Boolean(userId.value),
        watch: false,
        default: () => ({ data: [], unread: 0 }),
        getCachedData: (key, n, ctx) =>
            ctx.cause !== 'refresh:manual' ? n.payload.data[key] : n.static.data[key],
    })
    if (import.meta.client) {
        watch(userId, (nextId) => {
            if (syncedUserId.value === nextId) return
            syncedUserId.value = nextId
            clear()
            if (nextId) void refresh()
        })
    }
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
    }
}
