import type { MaybeRefOrGetter, Ref } from 'vue'

interface ResolveJob {
    id: string
    url: string
    status: 'queued' | 'resolving' | 'failed' | 'added' | 'duplicate'
    error?: 'resolveFailed' | 'addFailed'
}

export const useCatalogItemSearch = (
    onSelect: (item: CatalogItemView) => boolean | void,
    options: {
        searchTerm?: Ref<string>
        endpoint?: MaybeRefOrGetter<string>
        selectedIds?: MaybeRefOrGetter<readonly string[]>
        atLimit?: MaybeRefOrGetter<boolean>
    } = {},
) => {
    const searchTerm = options.searchTerm ?? ref('')
    const results = ref<CatalogItemView[]>([])
    const pagination = ref<PaginationResponse<CatalogItemView[]>['pagination']>()
    const [pending, composing, active, tooManyUrls] = [
        ref(false),
        ref(false),
        ref(false),
        ref(false),
    ]
    const failedPage = ref<number>()
    const jobs = ref<ResolveJob[]>([])
    const selectedIds = computed(() => toValue(options.selectedIds) ?? [])
    const atLimit = computed(() => toValue(options.atLimit) ?? false)
    const urls = computed(() =>
        [...new Set(searchTerm.value.match(/https?:\/\/[^\s<>"']+/giu) ?? [])].filter((u) =>
            URL.canParse(u),
        ),
    )
    let generation = 0,
        session = 0,
        fetching = false
    let request: AbortController | undefined
    const resolving = new Set<AbortController>()

    const fetchResults = async (page = 1) => {
        if (fetching || composing.value || !active.value) return
        const current = generation
        const controller = (request = new AbortController())
        fetching = pending.value = true
        failedPage.value = undefined
        try {
            const res = await $fetch<PaginationResponse<CatalogItemView[]>>(
                toValue(options.endpoint) ?? '/api/items',
                {
                    query: {
                        q: searchTerm.value.trim().slice(0, 100) || undefined,
                        page,
                        limit: 24,
                    },
                    signal: controller.signal,
                },
            )
            if (current !== generation) return
            const next = page === 1 ? res.data : [...results.value, ...res.data]
            results.value = [...new Map(next.map((i) => [i.id, i])).values()]
            pagination.value = res.pagination
        } catch (error) {
            if (current === generation && !controller.signal.aborted) {
                failedPage.value = page
                console.error('Failed to search items:', error)
            }
        } finally {
            if (current === generation) fetching = pending.value = false
        }
    }

    const search = useDebounceFn(fetchResults, 300, { maxWait: 600 })
    const queueSearch = () => {
        generation += 1
        request?.abort()
        fetching = false
        results.value = []
        pagination.value = failedPage.value = undefined
        pending.value = active.value
        if (active.value && !composing.value) void search()
    }
    watch([searchTerm, () => toValue(options.endpoint)], queueSearch, { flush: 'sync' })

    const activate = () => {
        if (active.value) return
        active.value = true
        queueSearch()
    }
    const selectItem = (item: CatalogItemView) =>
        selectedIds.value.includes(item.id)
            ? ('duplicate' as const)
            : atLimit.value || onSelect(item) === false
              ? ('failed' as const)
              : ('added' as const)

    const runQueue = () => {
        while (resolving.size < 4) {
            const job = jobs.value.find(({ status }) => status === 'queued')
            if (!job) return
            const current = session
            const controller = new AbortController()
            resolving.add(controller)
            job.status = 'resolving'
            void $fetch<CatalogItemView>('/api/items/resolve', {
                method: 'POST',
                body: { reference: job.url },
                signal: controller.signal,
            })
                .then((item) => {
                    if (current !== session) return
                    job.status = selectItem(item)
                    if (job.status === 'failed') job.error = 'addFailed'
                })
                .catch((error: unknown) => {
                    if (current !== session || controller.signal.aborted) return
                    job.status = 'failed'
                    job.error = 'resolveFailed'
                    console.error('Failed to resolve item URL:', error)
                })
                .finally(() => {
                    resolving.delete(controller)
                    if (current === session) runQueue()
                })
        }
    }

    const resolveUrls = () => {
        const known = new Set(jobs.value.map(({ url }) => url))
        const next = urls.value.filter((u) => !known.has(u))
        tooManyUrls.value = next.length > 32
        if (tooManyUrls.value || atLimit.value) return
        jobs.value.push(
            ...next.map((url) => ({ id: crypto.randomUUID(), url, status: 'queued' as const })),
        )
        searchTerm.value = ''
        runQueue()
    }

    const retryJob = (id: string) => {
        const job = jobs.value.find((c) => c.id === id)
        if (!job || job.status !== 'failed' || atLimit.value) return
        job.status = 'queued'
        job.error = undefined
        runQueue()
    }

    const reset = () => {
        session += 1
        active.value = composing.value = tooManyUrls.value = false
        searchTerm.value = ''
        queueSearch()
        for (const c of resolving) c.abort()
        resolving.clear()
        jobs.value = []
    }
    onScopeDispose(reset)

    return {
        searchTerm,
        results,
        pagination,
        pending,
        failedPage,
        composing,
        jobs,
        urls,
        tooManyUrls,
        selectedIds,
        atLimit,
        activate,
        fetchResults,
        queueSearch,
        selectItem,
        resolveUrls,
        retryJob,
        reset,
    }
}

export type CatalogItemSearchSession = ReturnType<typeof useCatalogItemSearch>
