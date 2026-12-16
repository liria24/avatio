<script lang="ts" setup>
const props = withDefaults(
    defineProps<{
        badges?: { badge: UserBadge; createdAt?: string }[]
        size?: 'xs' | 'sm' | 'md' | 'lg'
    }>(),
    {
        badges: () => [],
        size: 'md',
    },
)
const BASE_SIZES = { xs: 14, sm: 16, md: 20, lg: 26 } as const
const { badgeDefinitions } = useBadges()
const badgeEntries = computed(
    () =>
        Object.entries(badgeDefinitions.value) as [
            UserBadge,
            (typeof badgeDefinitions.value)[UserBadge],
        ][],
)
</script>

<template>
    <div v-if="props.badges?.length" class="flex items-center gap-1 empty:hidden">
        <template v-for="[id, def] in badgeEntries" :key="id">
            <UTooltip
                v-if="props.badges.some((b) => b.badge === id)"
                :text="def.label"
                :delay-duration="50"
            >
                <Icon :name="def.icon" :size="Math.round(BASE_SIZES[props.size] * def.iconScale)" />
            </UTooltip>
        </template>
    </div>
</template>
