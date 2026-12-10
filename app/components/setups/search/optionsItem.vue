<script lang="ts" setup>
const { itemId } = defineProps<{ itemId: CatalogItemView['id'] }>()
const emit = defineEmits<{ remove: [itemId: CatalogItemView['id']] }>()
const { data: item } = useFetch<CatalogItemView>(`/api/items/${itemId}`, {
    immediate: true,
    dedupe: 'defer',
})
</script>

<template>
    <div class="bg-accented flex max-w-56 items-center gap-2 rounded-lg p-2">
        <template v-if="item">
            <NuxtImg
                :src="item.image || undefined"
                :height="48"
                :width="48"
                format="avif"
                alt=""
                loading="lazy"
                fetchpriority="low"
                class="bg-muted aspect-square size-9 shrink-0 rounded-lg object-cover"
            />
            <p class="line-clamp-2 text-xs">{{ item.name }}</p>
            <UButton
                icon="mingcute:close-line"
                variant="ghost"
                size="sm"
                :aria-label="$t('search.options.removeItem', { name: item.name })"
                @click="emit('remove', itemId)"
            />
        </template>
        <div v-else class="flex w-24 justify-start p-2">
            <Icon name="svg-spinners:ring-resize" size="20" class="text-dimmed shrink-0" />
        </div>
    </div>
</template>
