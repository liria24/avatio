<script setup lang="ts">
import { cn } from 'cn'

const props = defineProps<{
    images: NonNullable<Serialized<Setup>['images']>
    points: SetupPoint[]
    entries: SetupEntryView[]
    name: string
}>()
const emit = defineEmits<{ selectEntry: [entryId: string] }>()

const NAV_BTN_CLASS =
    'bg-default/80 ring-accented hover:bg-elevated absolute top-1/2 z-20 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-full ring-1 backdrop-blur-sm transition-colors disabled:opacity-40 aria-disabled:opacity-40'
const selectedIndex = ref(0)
const expanded = ref(false)
const highlightedPointId = ref<string>()
const imageViewer = useImageViewerModal()
const entryById = computed(() => new Map(props.entries.map((e) => [e.id, e])))
const visiblePoints = computed(() =>
    props.points.filter(
        (p) =>
            entryById.value.get(p.entryId)?.catalogItem.primarySource?.availability === 'available',
    ),
)
const pointsByImageId = computed(() => {
    const map = new Map<string, SetupPoint[]>()
    for (const p of visiblePoints.value) {
        let list = map.get(p.imageId)
        if (!list) map.set(p.imageId, (list = []))
        list.push(p)
    }
    return map
})

const selectPoint = (point: SetupPoint) => {
    highlightedPointId.value = point.id
    emit('selectEntry', point.entryId)
}
const showEntry = (entryId: string) => {
    const point = visiblePoints.value.find((c) => c.entryId === entryId)
    const idx = point ? props.images.findIndex(({ id }) => id === point.imageId) : -1
    if (!point || idx < 0) return
    selectedIndex.value = idx
    highlightedPointId.value = point.id
}
defineExpose({ showEntry })
</script>

<template>
    <section v-if="images.length" class="flex w-full flex-col gap-3">
        <UiCarousel v-model:page="selectedIndex" :aria-label="name" class="relative w-full">
            <UiCarouselPrevious
                v-if="images.length > 1"
                :aria-label="$t('previous')"
                :class="`${NAV_BTN_CLASS} left-1`"
            >
                <Icon name="mingcute:left-line" size="18" />
            </UiCarouselPrevious>

            <UiCarouselViewport
                class="[scrollbar-width:none] overflow-x-auto [&::-webkit-scrollbar]:hidden"
            >
                <UiCarouselContent class="flex snap-x snap-mandatory">
                    <UiCarouselItem
                        v-for="(image, index) in images"
                        :key="image.id"
                        class="w-full shrink-0 snap-center px-10 py-2"
                    >
                        <div class="relative mx-auto w-fit max-w-full">
                            <button
                                type="button"
                                :aria-label="$t('imageViewer.open', { name, index: index + 1 })"
                                aria-haspopup="dialog"
                                class="block max-w-full cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4"
                                @click="
                                    imageViewer.open({
                                        src: image.url,
                                        alt: `${name}${$t('setup.viewer.imageAlt')}`,
                                    })
                                "
                            >
                                <NuxtImg
                                    :src="image.url"
                                    :width="
                                        image.height > 720
                                            ? Math.round((image.width * 720) / image.height)
                                            : image.width
                                    "
                                    :height="Math.min(image.height, 720)"
                                    format="avif"
                                    :preload="index === 0"
                                    :loading="index === 0 ? 'eager' : 'lazy'"
                                    :fetchpriority="index === 0 ? 'high' : 'low'"
                                    :alt="`${name}${$t('setup.viewer.imageAlt')}`"
                                    class="max-h-180 max-w-full cursor-zoom-in rounded-lg object-contain"
                                />
                            </button>
                            <SetupsViewerItemPoints
                                v-if="pointsByImageId.get(image.id)?.length"
                                :points="pointsByImageId.get(image.id)!"
                                :entry-by-id
                                :expanded
                                :highlighted-point-id
                                @select="selectPoint"
                            />
                        </div>
                    </UiCarouselItem>
                </UiCarouselContent>
            </UiCarouselViewport>

            <UiCarouselNext
                v-if="images.length > 1"
                :aria-label="$t('next')"
                :class="`${NAV_BTN_CLASS} right-1`"
            >
                <Icon name="mingcute:right-line" size="18" />
            </UiCarouselNext>
        </UiCarousel>

        <div
            v-if="visiblePoints.length || images.length > 1"
            class="flex flex-wrap items-center justify-center gap-2"
        >
            <UButton
                v-if="visiblePoints.length"
                :label="$t(expanded ? 'setup.viewer.collapsePoints' : 'setup.viewer.expandPoints')"
                :icon="expanded ? 'mingcute:close-line' : 'mingcute:map-pin-fill'"
                variant="soft"
                size="sm"
                @click="expanded = !expanded"
            />
            <template v-if="images.length > 1">
                <button
                    v-for="(image, index) in images"
                    :key="image.id"
                    type="button"
                    :aria-label="`${name} ${index + 1}`"
                    :aria-current="selectedIndex === index ? 'true' : undefined"
                    :class="
                        cn(
                            'overflow-hidden rounded-md ring-2 transition-opacity',
                            selectedIndex === index
                                ? 'ring-primary'
                                : 'opacity-60 ring-transparent',
                        )
                    "
                    @click="selectedIndex = index"
                >
                    <NuxtImg
                        :src="image.url"
                        alt=""
                        width="64"
                        height="64"
                        format="avif"
                        loading="lazy"
                        fetchpriority="low"
                        class="size-12 object-cover"
                    />
                </button>
            </template>
        </div>
    </section>
</template>
