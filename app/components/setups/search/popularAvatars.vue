<script lang="ts" setup>
const emit = defineEmits<{ select: [id: CatalogItemView['id']] }>()
const { data: popularAvatars } = await useFetch('/api/items/popular-avatars', {
    key: 'popular-avatars',
    dedupe: 'defer',
    default: () => [],
})
</script>

<template>
    <div class="flex flex-col gap-6">
        <div class="flex items-center gap-2">
            <Icon name="mingcute:baby-fill" size="22" class="text-muted" />
            <h2 class="text-xl leading-none font-semibold text-nowrap">
                {{ $t('search.popularAvatarsTitle') }}
            </h2>
        </div>

        <div class="flex flex-wrap items-center justify-center gap-5">
            <button
                v-for="(avatar, index) in popularAvatars"
                :key="`avatar-${index}`"
                :aria-label="`Search for ${avatar.name}`"
                class="group relative size-32 cursor-pointer overflow-hidden rounded-lg"
                @click="emit('select', avatar.id)"
            >
                <div
                    class="absolute inset-0 flex items-center justify-center bg-black/60 opacity-0 transition-opacity group-hover:opacity-100"
                >
                    <span class="p-1 text-center text-sm font-semibold text-white">{{
                        avatar.displayNameOverride || avatarShortName(avatar.name)
                    }}</span>
                </div>
                <NuxtImg
                    :src="avatar.image || undefined"
                    :width="128"
                    :height="128"
                    format="avif"
                    fit="cover"
                    alt=""
                    loading="lazy"
                    fetchpriority="low"
                    class="bg-muted aspect-square size-full shrink-0 rounded-lg object-cover"
                />
            </button>
        </div>
    </div>
</template>
