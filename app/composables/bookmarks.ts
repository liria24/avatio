export const useBookmarks = () => {
    const { t } = useI18n()
    const toast = useActionToast()
    const { user } = useUserSession()

    const toggle = async (setupId: Setup['id'], isBookmarked: boolean) => {
        try {
            await $fetch(`/api/setups/bookmarks/${setupId}`, {
                method: isBookmarked ? 'DELETE' : 'POST',
            })
            toast.notify(
                isBookmarked ? 'info' : 'success',
                t(isBookmarked ? 'toast.bookmarks.removed' : 'toast.bookmarks.added'),
                {
                    id: `bookmark-${isBookmarked ? 'removed' : 'added'}-${setupId}`,
                },
            )
            return true
        } catch (error) {
            console.error('Error toggling bookmark:', error)
            toast.error(t('toast.bookmarks.toggleFailed'), { id: 'bookmark-toggle-failed' })
            return false
        }
    }

    const getBookmarkStatus = async (setupId: Setup['id'], immediate = true) => {
        const { data, status, refresh } = await useFetch<{ bookmarked: boolean }>(
            `/api/setups/bookmarks/${setupId}`,
            {
                key: computed(() => `bookmark-${user.value?.id || 'anonymous'}-${setupId}`),
                dedupe: 'defer',
                default: () => ({ bookmarked: false }),
                immediate,
            },
        )
        return { isBookmarked: computed(() => data.value.bookmarked), status, refresh }
    }

    return { toggle, getBookmarkStatus }
}
