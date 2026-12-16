<script setup lang="ts">
const { locales, setLocale } = useI18n()
const items = computed(() =>
    locales.value.map((l) => ({ label: l.name, icon: l.icon, onSelect: () => setLocale(l.code) })),
)
</script>

<template>
    <ClientOnly>
        <UDropdownMenu :items :content="{ align: 'center', side: 'bottom', sideOffset: 8 }">
            <UTooltip :text="$t('language')" :delay-duration="50">
                <UButton
                    icon="mingcute:translate-2-line"
                    :aria-label="$t('language')"
                    variant="ghost"
                />
            </UTooltip>
        </UDropdownMenu>
        <template #fallback>
            <UButton
                icon="mingcute:translate-2-line"
                :aria-label="$t('language')"
                variant="ghost"
            />
        </template>
    </ClientOnly>
</template>
