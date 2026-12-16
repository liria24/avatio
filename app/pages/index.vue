<script setup lang="ts">
const { user, loggedIn, preferences } = useViewerContext()
const login = useLoginModal()
const { t, locale } = useI18n()
const { update } = useUserSettingsUpdate()

const { data: latestChangelog } = useFetch('/api/changelogs/latest', {
    key: computed(() => `latest-changelog-${locale.value}`),
    query: { lang: locale.value },
    dedupe: 'defer',
    immediate: !loggedIn.value,
})

type Tab = 'latest' | 'owned' | 'bookmarked'
const _tab = useRouteQuery<Tab | null>('tab', null, { mode: 'push' })
const tab = computed<Tab>({
    get: () => (_tab.value === 'owned' || _tab.value === 'bookmarked' ? _tab.value : 'latest'),
    set: (v) => (_tab.value = v !== 'latest' ? v : null),
})
const tabItems = computed(() => [
    { label: t('index.tabs.latest'), value: 'latest' },
    { label: t('index.tabs.me'), value: 'owned' },
    { label: t('index.tabs.bookmarks'), value: 'bookmarked' },
])
const heroUi = {
    container: 'py-12 sm:py-18 lg:py-26',
    title: 'sm:text-6xl wrap-anywhere break-keep',
    headline: 'mb-6',
}
const tabsUi = {
    root: 'w-full items-stretch gap-5',
    list: 'gap-1 bg-transparent p-0',
    indicator: 'hidden',
    trigger:
        'grow-0 px-4 py-2 data-[state=active]:bg-inverted data-[state=inactive]:text-default hover:data-[state=inactive]:bg-elevated',
    content: 'flex flex-col items-start gap-5 data-[state=inactive]:hidden',
}
const [DefineSetupList, ReuseSetupList] = createReusableTemplate()

const showPrivate = ref(preferences.value.showPrivateSetups)
const entrance = useSetupEntrance()
const displayedTab = computed<Tab>(() => (loggedIn.value ? tab.value : 'latest'))
const showPrivateDebounced = refDebounced(showPrivate, 300)
watch(
    () => preferences.value.showPrivateSetups,
    (v) => (showPrivate.value = v),
)

const lists = {
    latest: useSetupsList('latest', {
        immediate: displayedTab.value === 'latest',
        onAppend: (ids) => entrance.append('latest', ids),
    }),
    owned: useSetupsList('owned', {
        username: computed(() => user.value?.username ?? undefined),
        query: computed(() => ({ includePrivate: showPrivateDebounced.value })),
        immediate: loggedIn.value && tab.value === 'owned',
    }),
    bookmarked: useSetupsList('bookmarked', {
        immediate: loggedIn.value && tab.value === 'bookmarked',
    }),
}
const activeList = computed(() => lists[displayedTab.value])
const setups = computed(() => activeList.value.setups.value)
const loading = computed(() => activeList.value.status.value === 'pending')

watch(
    displayedTab,
    (v) => {
        entrance.display(v, false, [])
        if (lists[v].status.value === 'idle') void lists[v].refresh()
    },
    { flush: 'sync' },
)
const cardEntrance = computed(() =>
    entrance.display(
        displayedTab.value,
        activeList.value.status.value === 'success',
        setups.value.map((s) => s.id),
    ),
)

useInfiniteScroll(import.meta.client ? document : undefined, () => lists.latest.loadMore(), {
    distance: 600,
    canLoadMore: () =>
        (!loggedIn.value || tab.value === 'latest') &&
        lists.latest.status.value === 'success' &&
        !!lists.latest.pagination.value?.hasNext,
})
watchDebounced(
    showPrivateDebounced,
    (val) => val !== preferences.value.showPrivateSetups && update({ showPrivateSetups: val }),
    { debounce: 500 },
)

const splitWbr = (text: string) => text.split(/<wbr\s*\/?>/i)

useSeo({
    title: t('index.seo.title'),
    titleTemplate: '%s',
    description: t('index.seo.description'),
    image: '/ogp_2.png',
    twitterCard: 'summary_large_image',
    schemaOrg: { webSite: true },
})
</script>

<template>
    <div class="flex w-full flex-col gap-6">
        <UPageHero v-if="!loggedIn" :ui="heroUi">
            <template v-if="latestChangelog" #headline>
                <UButton
                    :to="$localePath({ path: '/changelogs' })"
                    :label="latestChangelog.title"
                    variant="soft"
                    color="neutral"
                    class="rounded-full px-4"
                />
            </template>
            <template #title>
                <span>
                    <template v-for="(part, i) in splitWbr($t('index.hero.title'))" :key="i">
                        <wbr v-if="i > 0" />{{ part }}
                    </template>
                </span>
            </template>
            <template #description>
                <p class="wrap-anywhere break-keep">
                    <template v-for="(part, i) in splitWbr($t('index.hero.description'))" :key="i">
                        <wbr v-if="i > 0" />{{ part }}
                    </template>
                </p>
            </template>
            <template #links>
                <div>
                    <UButton
                        :label="$t('login')"
                        color="neutral"
                        variant="outline"
                        class="hover:bg-inverted hover:text-inverted rounded-full px-6 py-2"
                        @click="login.open()"
                    />
                </div>
            </template>
        </UPageHero>

        <DefineSetupList>
            <SetupsList :key="displayedTab" :setups :loading :entrance="cardEntrance" />
            <UButton
                v-if="(!loggedIn || tab === 'latest') && lists.latest.pagination.value?.hasNext"
                :loading
                :label="$t('more')"
                @click="lists.latest.loadMore()"
            />
        </DefineSetupList>

        <div class="relative flex w-full flex-col items-start gap-5">
            <template v-if="loggedIn">
                <h1 class="sr-only">{{ $t('index.seo.title') }}</h1>
                <UTabs
                    :model-value="tab"
                    :items="tabItems"
                    activation-mode="manual"
                    color="neutral"
                    :ui="tabsUi"
                    @update:model-value="
                        (v) => (v === 'latest' || v === 'owned' || v === 'bookmarked') && (tab = v)
                    "
                >
                    <template #content><ReuseSetupList /></template>
                </UTabs>
                <USwitch
                    v-if="tab === 'owned'"
                    v-model="showPrivate"
                    :aria-label="$t('index.showPrivate')"
                    size="sm"
                    class="absolute top-2 right-0"
                >
                    <template #label><Icon name="mingcute:lock-fill" size="16" /></template>
                </USwitch>
            </template>
            <template v-else>
                <h1 class="text-lg font-medium text-nowrap">{{ $t('index.tabs.latest') }}</h1>
                <ReuseSetupList />
            </template>
        </div>
    </div>
</template>
