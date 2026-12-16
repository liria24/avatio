<script setup lang="ts">
import { cn } from 'cn'

const id = useRouteParams('id', undefined, { transform: String })
const { app } = useAppConfig()
const route = useRoute()
const { t } = useI18n()
const toast = useActionToast()
const { user, loggedIn, preferences } = useViewerContext()
const pointViewerId = user.value?.id
const { share, isSupported: shareSupported } = useShare()
const location = useBrowserLocation()
const { copy, copied } = useClipboard({ source: location.value.href })
const overlay = useOverlay()
const { toggle: toggleBookmarkAction } = useBookmarks()
const setupPath = useSetupPath()
const openLogin = () => useLoginModal({ props: { callbackURL: route.fullPath } }).open()

if (!id.value) throw showError({ status: 400, statusText: t('errors.invalidId') })
const canonicalPath = setupPath(id.value)
if (route.path !== canonicalPath)
    await navigateTo(
        { path: canonicalPath, query: route.query },
        { redirectCode: 308, replace: true },
    )

const { data: setup, status } = loggedIn.value ? await useViewerSetup(id) : await useSetup(id)
if (status.value === 'error' || (status.value === 'success' && !setup.value))
    throw showError({ status: 404, statusText: t('errors.setupNotFound') })

const hasBookmarked = () =>
    Boolean(setup.value && 'bookmarked' in setup.value && setup.value.bookmarked)
const isBookmarked = ref(hasBookmarked())
const bookmarkPending = ref(false)
watch(hasBookmarked, (v) => (isBookmarked.value = v))
const toggleBookmark = async () => {
    bookmarkPending.value = true
    try {
        if (await toggleBookmarkAction(setup.value!.id, isBookmarked.value))
            isBookmarked.value = !isBookmarked.value
    } finally {
        bookmarkPending.value = false
    }
}

const itemCategory = useItemCategory()
const gallery = ref<{ showEntry: (entryId: string) => void }>()
const highlightedEntryId = ref<string>()
const selectEntry = async (entryId: string) => {
    highlightedEntryId.value = entryId
    await nextTick()
    document
        .getElementById(`setup-entry-${entryId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}
const showEntryPoints = (entryId: string) => {
    gallery.value?.showEntry(entryId)
    void selectEntry(entryId)
}
const visiblePoints = computed(() =>
    user.value?.id === pointViewerId && !user.value?.banned ? (setup.value?.points ?? []) : [],
)
const pointCountByEntry = computed(() => {
    const map = new Map<string, number>()
    for (const p of visiblePoints.value) map.set(p.entryId, (map.get(p.entryId) ?? 0) + 1)
    return map
})
const categorizedItems = computed(() => {
    if (!setup.value) return
    const grouped: Record<string, SetupEntryView[]> = {}
    for (const entry of setup.value.entries) {
        if (entry.catalogItem.primarySource?.availability !== 'available') continue
        ;(grouped[entry.category || 'other'] ??= []).push(entry)
    }
    const keys = [
        ...Object.keys(itemCategory).filter((k) => grouped[k]),
        ...Object.keys(grouped).filter((k) => !(k in itemCategory)),
    ]
    return Object.fromEntries(keys.map((k) => [k, grouped[k]!]))
})

const shareLinks = useShareLinks({ title: () => setup.value?.name, utm: false })
const copyLink = () =>
    copy(location.value.href)
        .then(() =>
            toast.raw.add({
                id: 'link-copied',
                icon: 'mingcute:check-line',
                title: t('shareButton.linkCopied'),
            }),
        )
        .catch(() => toast.error(t('shareButton.linkCopyFailed'), { id: 'link-copy-failed' }))
const shareSetup = () =>
    share({
        title: setup.value?.name,
        text: setup.value?.description || undefined,
        url: location.value.href,
    })
const toggleVisibility = () =>
    (setup.value?.hidAt ? useSetupUnhideModal : useSetupHideModal)({
        props: { setupId: id.value },
    }).open()

onBeforeRouteLeave(() => overlay.closeAll())
if (!setup.value?.public) useSeoMeta({ robots: 'noindex, nofollow' })
const s = setup.value
useSeo({
    title: `${s?.name} @${s?.user.name}`,
    description: s?.description || undefined,
    image: s?.images?.[0]?.url || '/ogp_2.png',
    twitterCard: 'summary_large_image',
    schemaOrg: {
        webPage: {
            datePublished: s?.createdAt,
            dateModified: s?.updatedAt,
            author: {
                username: s?.user.username || '',
                name: s?.user.name || '',
                description: s?.user.bio || undefined,
                image: s?.user.image || undefined,
            },
            breadcrumb: [
                { name: s?.user.name || '', item: `/@${s?.user.username}` },
                { name: s?.name || '', item: canonicalPath },
            ],
        },
    },
})
</script>

<template>
    <UPage
        v-if="setup"
        :ui="{
            center: 'lg:col-span-7 my-3 flex w-full flex-col items-start gap-10',
            right: 'lg:col-span-3',
        }"
    >
        <LazyUAlert
            v-if="setup.hidAt"
            icon="mingcute:eye-close-fill"
            :title="$t('setup.viewer.hiddenNotice')"
            :description="`${$t('setup.viewer.reason')}: ${setup.hidReason || $t('setup.viewer.reasonUnknown')}`"
            variant="subtle"
            :actions="[
                {
                    to: `mailto:${app.mailaddress}?subject=${$t('setup.viewer.objectToHidingSubject')}%20(ID: ${setup.id})`,
                    target: '_blank',
                    external: true,
                    label: $t('setup.viewer.objectToHiding'),
                    variant: 'soft',
                },
            ]"
            class="w-full"
        />

        <SetupsViewerGallery
            v-if="setup.images?.length"
            ref="gallery"
            :images="setup.images"
            :points="visiblePoints"
            :entries="setup.entries"
            :name="setup.name"
            @select-entry="selectEntry"
        />

        <div class="flex w-full flex-col gap-6">
            <div class="flex items-center gap-2">
                <h1 class="text-highlighted sentence text-3xl font-bold">{{ setup.name }}</h1>
                <div class="ml-auto flex items-center gap-1">
                    <UButton
                        loading-auto
                        :loading="bookmarkPending"
                        :icon="isBookmarked ? 'mingcute:bookmark-fill' : 'mingcute:bookmark-line'"
                        :aria-label="
                            $t(isBookmarked ? 'setup.viewer.unbookmark' : 'setup.viewer.bookmark')
                        "
                        :color="isBookmarked ? 'secondary' : 'primary'"
                        variant="outline"
                        :ui="{ base: 'ring-muted p-2 rounded-lg', leadingIcon: 'size-4.5' }"
                        @click="loggedIn ? toggleBookmark() : openLogin()"
                    />
                </div>
            </div>
            <SetupsViewerInfo :setup class="w-full" />
            <p
                v-if="setup.description?.length"
                class="sentence text-toned text-sm/relaxed whitespace-pre-wrap"
            >
                {{ setup.description }}
            </p>
        </div>

        <div class="flex w-full flex-col gap-7">
            <div
                v-for="(items, key) in categorizedItems"
                :key="`category-${key}`"
                class="flex flex-col gap-4 empty:hidden"
            >
                <template v-if="items?.length">
                    <div class="flex items-center gap-2">
                        <Icon
                            :name="
                                itemCategory[key as keyof typeof itemCategory]?.icon ||
                                'mingcute:box-3-fill'
                            "
                            :size="22"
                            class="text-muted shrink-0"
                        />
                        <h2 class="text-lg leading-none font-semibold text-nowrap">
                            {{ itemCategory[key as keyof typeof itemCategory]?.label || key }}
                        </h2>
                    </div>
                    <div
                        v-for="(item, index) in items"
                        :id="`setup-entry-${item.id}`"
                        :key="`item-${key}-${index}`"
                        :class="
                            cn(
                                'scroll-mt-4 rounded-xl ring-2 ring-transparent transition-all',
                                highlightedEntryId === item.id && 'ring-primary',
                            )
                        "
                    >
                        <SetupsViewerItem
                            :entry="item"
                            :show-nsfw="preferences.showNsfw"
                            :point-count="pointCountByEntry.get(item.id) ?? 0"
                            @show-points="showEntryPoints(item.id)"
                            @report-item="
                                loggedIn
                                    ? useReportItemModal().open({ itemId: $event })
                                    : openLogin()
                            "
                        />
                    </div>
                </template>
            </div>

            <template v-if="setup.failedItemsCount">
                <USeparator />
                <UAlert
                    icon="mingcute:question-fill"
                    :title="`${setup.failedItemsCount} ${$t('setup.viewer.failedItemsCount')}`"
                    :description="$t('setup.viewer.deleted')"
                    variant="subtle"
                    orientation="horizontal"
                    :actions="[
                        {
                            label: $t('errors.reportBug'),
                            to: 'https://github.com/liria24/avatio/issues/new?template=%F0%9F%9A%A7-bug-report.md',
                            target: '_blank',
                            variant: 'soft',
                        },
                    ]"
                />
            </template>
        </div>

        <div class="flex w-full flex-wrap items-center justify-end gap-1.5">
            <UFieldGroup size="sm" class="mr-auto">
                <UButton
                    :icon="copied ? 'mingcute:check-fill' : 'mingcute:link-fill'"
                    :label="$t(copied ? 'shareButton.copied' : 'shareButton.copyLink')"
                    variant="ghost"
                    @click="copyLink"
                />
                <UButton
                    :to="shareLinks.twitter"
                    target="_blank"
                    external
                    aria-label="X"
                    icon="mingcute:social-x-fill"
                    variant="ghost"
                />
                <UButton
                    v-if="shareSupported"
                    icon="mingcute:share-2-fill"
                    variant="ghost"
                    @click="shareSetup"
                />
            </UFieldGroup>
            <UButton
                v-if="user?.role === 'admin'"
                :icon="setup.hidAt ? 'mingcute:eye-2-fill' : 'mingcute:eye-close-fill'"
                :label="$t(setup.hidAt ? 'setup.viewer.show' : 'setup.viewer.hide')"
                variant="ghost"
                size="sm"
                @click="toggleVisibility"
            />
            <UButton
                icon="mingcute:flag-3-fill"
                :label="$t('report')"
                variant="ghost"
                size="sm"
                @click="
                    loggedIn ? useReportSetupModal({ props: { setupId: id } }).open() : openLogin()
                "
            />
        </div>

        <template #right>
            <UPageAside><SetupsViewerInfo :setup sidebar class="sticky top-3 pt-3" /></UPageAside>
        </template>
    </UPage>
</template>
