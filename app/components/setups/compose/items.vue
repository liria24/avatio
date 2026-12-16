<script lang="ts" setup>
import type { SetupComposeEntry } from '~/composables/setupComposeEntries'

const itemCategory = useItemCategory()
const compose = useSetupCompose()
const { entries, totalItemsCount, itemSearch, itemScrollTop, values, canUseItemPoints } = compose
const list = ref<HTMLElement>()
const root = useTemplateRef<HTMLElement>('root')
const announcement = ref('')
const { t } = useI18n()
const itemCategories = itemCategorySchema.options

const itemsByCategory = computed(() => {
    const map = new Map<ItemCategory, SetupComposeEntry[]>()
    for (const e of entries.value) {
        let bucket = map.get(e.category)
        if (!bucket) map.set(e.category, (bucket = []))
        bucket.push(e)
    }
    return map
})
const getByCat = (c: ItemCategory) => itemsByCategory.value.get(c) ?? []

const moveItem = (item: SetupComposeEntry, dir: -1 | 1) => {
    const next = [...getByCat(item.category)]
    const from = next.findIndex(({ id }) => id === item.id)
    const to = from + dir
    if (from < 0 || to < 0 || to >= next.length) return
    next.splice(to, 0, next.splice(from, 1)[0]!)
    compose.reorderCategory(item.category, next)
    announcement.value = t('reorder.position', {
        name: item.name,
        position: to + 1,
        count: next.length,
    })
}

const removeEntry = async (item: SetupComposeEntry) => {
    const idx = itemCategories.flatMap(getByCat).findIndex(({ id }) => id === item.id)
    compose.removeItem(item.category, item.id)
    await nextTick()
    const ordered = itemCategories.flatMap(getByCat)
    const next = ordered[Math.min(idx, ordered.length - 1)]
    ;(next
        ? root.value?.querySelector<HTMLElement>(
              `[data-entry-id="${CSS.escape(next.id)}"] [data-remove]`,
          )
        : root.value?.querySelector<HTMLInputElement>('input')
    )?.focus()
    announcement.value = t('dynamicFields.removed', { name: item.name })
}

const { data: suggestedItems } = await useFetch('/api/items/suggested', {
    query: { limit: 8 },
    dedupe: 'defer',
    default: () => [],
})
const restoreScroll = () => nextTick(() => list.value?.scrollTo({ top: itemScrollTop.value }))
onMounted(restoreScroll)
watch(totalItemsCount, (count, prev) => {
    if (count && !prev) void restoreScroll()
})
onBeforeUnmount(() => (itemScrollTop.value = list.value?.scrollTop ?? itemScrollTop.value))
</script>

<template>
    <div ref="root" class="contents">
        <p role="status" aria-live="polite" aria-atomic="true" class="sr-only">
            {{ announcement }}
        </p>
        <div
            :class="
                !totalItemsCount
                    ? 'm-auto flex w-full flex-col items-center gap-6 text-center'
                    : 'w-full'
            "
        >
            <p v-if="!totalItemsCount" class="text-xl">
                {{ $t('setup.compose.items.emptyPrompt') }}
            </p>
            <UFormField
                :help="!totalItemsCount ? $t('setup.compose.items.supportedPlatforms') : undefined"
                :ui="{ help: 'px-1 text-xs text-toned' }"
                :class="!totalItemsCount ? 'w-full max-w-sm' : 'w-full'"
            >
                <CommandPaletteItemSearch :session="itemSearch" class="w-full min-w-0" />
            </UFormField>
            <div
                v-if="!totalItemsCount && suggestedItems.length"
                class="flex max-w-md flex-wrap items-center gap-4"
            >
                <UTooltip
                    v-for="item in suggestedItems"
                    :key="item.id"
                    :text="item.name"
                    :delay-duration="50"
                >
                    <button
                        type="button"
                        :aria-label="item.name"
                        class="group relative cursor-pointer overflow-clip rounded-lg object-cover"
                        @click="compose.addItem(item)"
                    >
                        <NuxtImg
                            v-if="item.image"
                            :src="item.image"
                            :alt="item.name"
                            width="80"
                            height="80"
                            format="avif"
                            loading="lazy"
                            class="size-20 object-cover"
                        />
                        <span v-else class="bg-muted grid size-20 place-items-center"
                            ><Icon name="mingcute:package-2-fill" size="24"
                        /></span>
                        <span
                            class="absolute inset-0 grid place-items-center bg-white/50 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 dark:bg-black/60"
                        >
                            <Icon name="mingcute:add-line" size="24" class="text-highlighted" />
                        </span>
                        <span
                            class="ring-inverted/15 pointer-events-none absolute inset-0 rounded-lg ring-2"
                        />
                    </button>
                </UTooltip>
            </div>
        </div>

        <div
            v-if="totalItemsCount"
            ref="list"
            class="flex min-h-0 w-full grow scrollbar-thin scrollbar-thumb-(--ui-bg-accented) scrollbar-track-transparent flex-col gap-6 overflow-y-auto"
            @scroll="itemScrollTop = list?.scrollTop ?? 0"
        >
            <div
                v-for="category in itemCategories"
                :key="category"
                class="flex flex-col gap-4 empty:hidden"
            >
                <template v-if="getByCat(category).length">
                    <div class="flex items-center gap-2">
                        <Icon
                            :name="itemCategory[category]?.icon || 'mingcute:box-3-fill'"
                            :size="22"
                            class="text-muted shrink-0"
                        />
                        <h2 class="text-toned font-mono leading-none font-semibold text-nowrap">
                            {{ itemCategory[category]?.label || category }}
                        </h2>
                    </div>
                    <SortableList
                        :model-value="getByCat(category)"
                        :item-key="(e) => e.id"
                        class="flex h-full w-full flex-col gap-2"
                        @update:model-value="compose.reorderCategory(category, $event)"
                    >
                        <template #default="{ item, index, dragProps }">
                            <SetupsComposeItem
                                :index
                                :count="getByCat(category).length"
                                :unsupported="item.unsupported"
                                :shapekeys="item.shapekeys"
                                :note="item.note"
                                :item
                                :images="canUseItemPoints ? values.images : undefined"
                                :drag-props
                                class="m-0.5"
                                @change-category="compose.changeItemCategory(item.id, $event)"
                                @remove-item="removeEntry(item)"
                                @move="moveItem(item, $event)"
                                @place-item="compose.openImagePoints($event, item.id)"
                                @shapekey-add="compose.addShapekey($event)"
                                @shapekey-remove="compose.removeShapekey($event)"
                                @update:unsupported="
                                    compose.updateItem(item.id, { unsupported: $event })
                                "
                                @update:note="compose.updateItem(item.id, { note: $event || '' })"
                            />
                        </template>
                    </SortableList>
                </template>
            </div>
        </div>

        <div class="flex w-full items-center justify-end gap-2">
            <div
                :data-exceeded="totalItemsCount > 32"
                class="ring-accented ml-1 flex items-center gap-1.5 rounded-full py-1 pr-3 pl-2.5 ring-1 data-[exceeded=true]:ring-red-500"
            >
                <Icon name="mingcute:package-2-fill" size="16" class="text-muted shrink-0" />
                <span class="font-mono text-xs leading-none text-nowrap">
                    <span>{{ totalItemsCount }}</span>
                    <span v-if="totalItemsCount > 32"> / 32</span>
                </span>
            </div>
        </div>
    </div>
</template>
