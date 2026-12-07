<script setup lang="ts">
const { t } = useI18n()
const colorMode = useColorMode()
const items = computed(() =>
    (
        [
            ['system', 'mingcute:monitor-fill'],
            ['light', 'mingcute:sun-fill'],
            ['dark', 'mingcute:moon-fill'],
        ] as const
    ).map(([pref, icon]) => ({
        label: t(pref),
        icon,
        onSelect: () => (colorMode.preference = pref),
    })),
)
</script>

<template>
    <ClientOnly>
        <UDropdownMenu :items :content="{ align: 'center', side: 'bottom', sideOffset: 8 }">
            <UTooltip :text="t('theme')" :delay-duration="50">
                <UButton
                    :icon="colorMode.value === 'dark' ? 'mingcute:moon-fill' : 'mingcute:sun-fill'"
                    :aria-label="t('theme')"
                    variant="ghost"
                />
            </UTooltip>
        </UDropdownMenu>
        <template #fallback>
            <UButton icon="mingcute:palette-fill" :aria-label="t('theme')" variant="ghost" />
        </template>
    </ClientOnly>
</template>
