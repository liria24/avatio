import type { FetchResult } from 'nuxt/app'

const LIST_LIMITS = {
    latest: LATEST_SETUPS_LIST_PER_PAGE,
    owned: USER_SETUPS_LIST_PER_PAGE,
    bookmarked: BOOKMARKS_LIST_PER_PAGE,
} as const

export const useSetup = (id: MaybeRefOrGetter<Setup['id']>) =>
    useFetch(
        computed(() => `/api/setups/${toValue(id)}` as '/api/setups/:id'),
        {
            key: computed(() => `setup-${toValue(id)}`),
            dedupe: 'defer',
        },
    )

export const useViewerSetup = (id: MaybeRefOrGetter<Setup['id']>) => {
    const { user } = useUserSession()
    return useFetch(
        computed(() => `/api/me/setups/${toValue(id)}` as '/api/me/setups/:id'),
        {
            key: computed(() => `viewer-setup-${user.value?.id ?? ''}-${toValue(id)}`),
            dedupe: 'defer',
            headers: useRequestHeaders(['cookie']),
        },
    )
}

export const useSetupsList = (
    type?: 'latest' | 'owned' | 'bookmarked',
    options?: {
        username?: MaybeRefOrGetter<User['username'] | undefined>
        query?: MaybeRef<Record<string, unknown>>
        immediate?: boolean
        watch?: false
        onAppend?: (ids: string[]) => void
    },
) => {
    type ListResponse = NonNullable<FetchResult<'/api/setups', 'get'>>
    type ListItem = ListResponse['data'][number]

    const { user } = useUserSession()
    const baseQuery = computed(() => {
        const query: Record<string, unknown> = { ...(unref(options?.query) || {}) }
        if (type) {
            query.limit ??= LIST_LIMITS[type]
            const username = options?.username ? toValue(options.username) : undefined
            if (type === 'owned' && username) query.username = username
            if (type === 'bookmarked') query.bookmarked = true
        }
        return query
    })
    const cacheKey = computed(
        () =>
            `setups-${type || 'custom'}-${type === 'latest' || !type ? '' : user.value?.id || 'anonymous'}-${JSON.stringify(baseQuery.value)}`,
    )
    const appended = shallowRef<ListItem[]>([])
    const appendedPagination = shallowRef<ListResponse['pagination']>()
    const loadingMore = ref(false)
    let generation = 0

    const {
        data: firstPage,
        status: firstPageStatus,
        refresh: refreshFirstPage,
        clear: clearFirstPage,
    } = useFetch('/api/setups', {
        key: cacheKey,
        query: computed(() => ({ ...baseQuery.value, page: 1 })),
        dedupe: 'cancel',
        immediate: options?.immediate !== false,
        watch: options?.watch === false ? false : [cacheKey],
    })
    const setups = computed(() => {
        const seen = new Set<string>()
        return [...(firstPage.value?.data ?? []), ...appended.value].filter(
            (s) => !seen.has(s.id) && Boolean(seen.add(s.id)),
        )
    })
    const pagination = computed(() => appendedPagination.value ?? firstPage.value?.pagination)
    const status = computed(() => (loadingMore.value ? 'pending' : firstPageStatus.value))

    const resetAppended = () => {
        generation += 1
        appended.value = []
        appendedPagination.value = undefined
        loadingMore.value = false
    }
    if (options?.watch !== false) watch(cacheKey, resetAppended, { flush: 'sync' })

    const loadMore = async () => {
        if (loadingMore.value || firstPageStatus.value === 'pending' || !pagination.value?.hasNext)
            return
        loadingMore.value = true
        const gen = generation
        try {
            const res = await $fetch<ListResponse>('/api/setups', {
                query: { ...baseQuery.value, page: pagination.value.page + 1 },
            })
            if (generation !== gen) return
            const existing = new Set(setups.value.map((s) => s.id))
            const additions = res.data.filter((s) => !existing.has(s.id))
            appended.value = [...appended.value, ...additions]
            appendedPagination.value = res.pagination
            options?.onAppend?.(additions.map((s) => s.id))
        } catch (error) {
            console.error('Failed to load more setups:', error)
        } finally {
            if (generation === gen) loadingMore.value = false
        }
    }

    return {
        setups,
        status,
        pagination,
        loadMore,
        refresh: async () => {
            resetAppended()
            await refreshFirstPage()
        },
        clear: () => {
            resetAppended()
            clearFirstPage()
        },
    }
}

export const useDeleteSetup = (setupId: Setup['id']) => {
    const { t } = useI18n()
    const toast = useActionToast()
    return {
        deleteSetup: async () => {
            await $fetch(`/api/setups/${setupId}` as '/api/setups/:id', {
                method: 'DELETE',
                onResponseError({ error }) {
                    toast.raw.add({
                        title: t('toast.admin.setupDeleteFailed'),
                        description:
                            error instanceof Error
                                ? error.message
                                : t('toast.reports.unknownError'),
                        color: 'error',
                    })
                },
            })
            toast.raw.add({
                title: t('toast.admin.setupDeleted'),
                description: t('toast.admin.setupDeleteDescription'),
                color: 'success',
            })
        },
    }
}
