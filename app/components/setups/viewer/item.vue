<script lang="ts" setup>
import { cn } from 'cn'
import { withoutProtocol, withoutTrailingSlash } from 'ufo'

const {
    entry,
    showNsfw = false,
    pointCount = 0,
} = defineProps<{
    entry: SetupEntryView
    showNsfw?: boolean
    pointCount?: number
}>()
const emit = defineEmits<{ 'report-item': [itemId: string]; 'show-points': [] }>()

const { t, locale } = useI18n()
const localePath = useLocalePath()
const item = computed(() => entry.catalogItem)
const source = computed(() => item.value.primarySource)
const publisher = computed(() => source.value?.publisher)
const nsfwMask = createRef(entry.catalogItem.nsfw && !showNsfw)
const hasFooter = computed(() =>
    Boolean(entry.note?.length || entry.unsupported || entry.shapekeys?.length),
)
const shopPath = computed(() =>
    withoutTrailingSlash(withoutProtocol(publisher.value?.canonicalUrl || '')),
)
const providerIcon = computed(() => getCatalogProviderData(source.value?.providerKey).icon)
const menuItems = computed(() => [
    {
        to: localePath({ path: `/search?itemId=${item.value.id}` }),
        icon: 'mingcute:search-line',
        label: t('setup.viewer.searchByItem'),
    },
    {
        icon: 'mingcute:flag-3-fill',
        label: t('setup.viewer.reportItem'),
        onClick: () => emit('report-item', item.value.id),
    },
])
const stats = computed(() =>
    [
        source.value?.popularityCount != null && {
            icon:
                source.value.providerKey === 'github'
                    ? 'mingcute:star-line'
                    : 'mingcute:heart-line',
            label: source.value.popularityCount.toLocaleString(locale.value),
        },
        source.value?.forks != null && {
            icon: 'mingcute:git-branch-line',
            label: source.value.forks.toLocaleString(locale.value),
        },
        source.value?.version && { icon: 'mingcute:tag-line', label: source.value.version },
    ].filter((s): s is { icon: string; label: string } => Boolean(s)),
)
</script>

<template>
    <div
        class="bg-muted/30 ring-accented relative grid grid-flow-col grid-cols-[88px_auto] grid-rows-[auto_auto] gap-4 overflow-clip rounded-xl p-3 ring-1 sm:grid-cols-[max-content_auto] sm:p-4"
    >
        <UDropdownMenu :items="menuItems">
            <UButton
                :aria-label="$t('setup.viewer.showActions')"
                icon="mingcute:more-2-line"
                variant="ghost"
                class="absolute top-2 right-2"
            />
        </UDropdownMenu>

        <NuxtLink
            :to="source?.canonicalUrl"
            target="_blank"
            external
            :aria-label="item.name"
            :class="
                cn(
                    'group relative row-span-2 size-fit shrink-0 overflow-hidden rounded-lg select-none',
                    hasFooter && 'row-span-1 sm:row-span-2',
                )
            "
        >
            <template v-if="item.image">
                <NuxtImg
                    :src="item.image || undefined"
                    :width="112"
                    :height="112"
                    format="avif"
                    alt=""
                    loading="lazy"
                    fetchpriority="low"
                    class="aspect-square size-22 object-cover text-xs sm:size-28"
                />
                <div
                    class="inset-ring-inverted/15 pointer-events-none absolute inset-0 rounded-lg inset-ring-2"
                />
                <div
                    class="bg-default/80 absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100"
                >
                    <Icon :name="providerIcon" size="20" />
                    <Icon
                        name="mingcute:arrow-right-up-line"
                        size="20"
                        class="absolute top-2 right-2"
                    />
                </div>
            </template>
            <div
                v-else
                class="bg-muted flex aspect-square size-22 items-center justify-center sm:size-28"
            >
                <Icon :name="providerIcon" size="24" class="text-muted" />
            </div>
        </NuxtLink>

        <div
            :class="
                cn(
                    'order-last row-span-2 flex flex-col justify-center gap-2 sm:order-0',
                    hasFooter && 'row-span-1 sm:pt-1',
                )
            "
        >
            <NuxtLink
                :to="source?.canonicalUrl"
                target="_blank"
                external
                class="sentence hover:text-muted mr-8 line-clamp-2 w-fit text-left text-sm/relaxed font-semibold transition-colors sm:text-base/relaxed"
            >
                {{ item.name }}
            </NuxtLink>

            <div
                class="[&>*:not(:first-child)]:before:bg-accented flex flex-wrap items-center gap-y-2 [&>*:not(:first-child)]:relative [&>*:not(:first-child)]:before:absolute [&>*:not(:first-child)]:before:top-1/2 [&>*:not(:first-child)]:before:left-0 [&>*:not(:first-child)]:before:h-3 [&>*:not(:first-child)]:before:w-px [&>*:not(:first-child)]:before:-translate-y-1/2 [&>*:not(:first-child)]:before:content-['']"
            >
                <UTooltip
                    v-if="publisher"
                    :delay-duration="100"
                    :content="{ side: 'top' }"
                    :ui="{ content: 'flex flex-col items-start h-fit px-4 py-3 rounded-lg' }"
                >
                    <NuxtLink
                        :to="publisher.canonicalUrl"
                        target="_blank"
                        external
                        class="flex shrink-0 items-center justify-center pr-2"
                    >
                        <div v-if="publisher.image" class="relative">
                            <NuxtImg
                                :src="publisher.image"
                                :alt="publisher.name || ''"
                                :width="24"
                                :height="24"
                                format="avif"
                                loading="lazy"
                                fetchpriority="low"
                                class="aspect-square size-6 rounded-md object-cover"
                            />
                            <div
                                class="inset-ring-inverted/10 pointer-events-none absolute inset-0 rounded-md inset-ring-1"
                            />
                        </div>
                        <Icon v-else :name="providerIcon" size="16" class="text-muted mt-1" />
                    </NuxtLink>
                    <template #content>
                        <p class="text-sm">{{ publisher.name }}</p>
                        <p class="text-muted">{{ shopPath }}</p>
                    </template>
                </UTooltip>

                <span
                    v-if="source?.price"
                    class="text-muted px-2 font-mono text-xs leading-none text-nowrap"
                    >{{ source.price }}</span
                >

                <div
                    v-for="stat in stats"
                    :key="stat.icon"
                    class="flex w-fit items-center gap-1.5 px-2"
                >
                    <Icon :name="stat.icon" :size="15" class="text-muted shrink-0" />
                    <span class="text-muted font-mono text-xs leading-none text-nowrap">{{
                        stat.label
                    }}</span>
                </div>

                <UAvatarGroup v-if="source?.contributors?.length" :max="3" size="2xs" class="px-2">
                    <UTooltip
                        v-for="contributor in source.contributors"
                        :key="encodeURIComponent(contributor.name)"
                        :text="contributor.name"
                        :delay-duration="100"
                    >
                        <UAvatar
                            :src="`https://github.com/${contributor.name}.png`"
                            :alt="contributor.name"
                            icon="mingcute:user-3-fill"
                        />
                    </UTooltip>
                </UAvatarGroup>

                <LazyUBadge
                    v-if="item.nsfw"
                    icon="mingcute:forbid-circle-fill"
                    label="NSFW"
                    variant="soft"
                    class="px-2 font-mono text-xs font-semibold"
                />
            </div>
        </div>

        <div
            :data-noted="!!entry.note?.length"
            class="border-muted/60 col-span-2 flex items-end justify-end gap-1.5 border-t pt-2 empty:hidden sm:col-span-1 sm:mt-auto"
        >
            <div v-if="entry.note?.length" class="my-auto flex grow items-start gap-2">
                <Icon
                    name="mingcute:edit-3-fill"
                    :size="15"
                    class="text-muted/60 mt-[0.2rem] shrink-0"
                />
                <p class="sentence text-xs/relaxed whitespace-pre-wrap">{{ entry.note }}</p>
            </div>
            <UTooltip v-if="pointCount" :text="$t('setup.viewer.showItemPoints')">
                <UButton
                    icon="mingcute:map-pin-fill"
                    :label="String(pointCount)"
                    variant="soft"
                    size="sm"
                    class="rounded-lg p-2"
                    @click="emit('show-points')"
                />
            </UTooltip>
            <UTooltip
                v-if="entry.unsupported"
                :text="$t('setup.viewer.unavailableForAvatar')"
                :delay-duration="100"
            >
                <div class="bg-muted flex items-center justify-center gap-2 rounded-lg p-2">
                    <Icon name="mingcute:user-x-fill" :size="15" class="text-muted shrink-0" />
                </div>
            </UTooltip>
            <UPopover :content="{ align: 'center', side: 'right', sideOffset: 8 }">
                <UButton
                    v-if="entry.shapekeys?.length"
                    icon="mingcute:union-fill"
                    :label="entry.shapekeys.length.toString()"
                    variant="soft"
                    size="sm"
                    class="rounded-lg p-2"
                />
                <template #content>
                    <div class="flex min-w-48 flex-col gap-2 px-2 py-3">
                        <span class="mx-1 text-sm font-medium">{{
                            $t('setup.viewer.shapekeys')
                        }}</span>
                        <div class="flex flex-col rounded-lg">
                            <div
                                v-for="(key, index) in entry.shapekeys"
                                :key="'shapekey-' + index"
                                class="odd:bg-muted/40 flex items-center justify-between gap-3 rounded-md px-2 py-1"
                            >
                                <span class="text-toned font-mono text-xs">{{ key.name }}</span>
                                <CopyableButton
                                    :value="key.value.toString()"
                                    :label="
                                        key.value.toLocaleString(locale, {
                                            minimumFractionDigits: 1,
                                            maximumFractionDigits: 4,
                                        })
                                    "
                                    variant="link"
                                    size="sm"
                                    :ui="{ leadingIcon: 'size-3.5' }"
                                    class="p-0 font-mono"
                                />
                            </div>
                        </div>
                    </div>
                </template>
            </UPopover>
        </div>

        <div
            v-if="nsfwMask"
            class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 p-3 backdrop-blur-xl"
        >
            <UButton
                icon="mingcute:eye-2-fill"
                :label="$t('setup.viewer.showNsfw')"
                variant="soft"
                @click="nsfwMask = false"
            />
        </div>
    </div>
</template>
