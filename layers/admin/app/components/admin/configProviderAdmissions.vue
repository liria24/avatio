<script lang="ts" setup>
import type { ProviderAdmissionDecision } from '@avatio/core/catalog'
import type { ProviderAdmissionConfig } from '@avatio/core/contracts'

defineProps<{ providers: ProviderAdmissionConfig[] }>()
const emit = defineEmits<{
    setDecision: [pi: number, fi: number, oi: number, decision: ProviderAdmissionDecision]
    setConfiguredValues: [pi: number, fi: number, labels: string[]]
}>()
const facetLabel = (key: string) => key.replaceAll('-', ' ')
const decisions = [
    { value: 'allow' as const, label: 'Allow', color: 'success' as const },
    { value: 'deny' as const, label: 'Reject', color: 'error' as const },
]
</script>

<template>
    <UPageCard
        v-for="(provider, pi) in providers"
        :key="provider.providerKey"
        :title="getCatalogProviderData(provider.providerKey).label"
        :description="`An item is admitted when ${provider.match === 'any' ? 'any' : 'all'} configured facets match.`"
        variant="subtle"
    >
        <div class="flex flex-col gap-5">
            <fieldset
                v-for="(facet, fi) in provider.facets"
                :key="facet.key"
                class="min-w-0 space-y-2"
            >
                <legend class="text-sm font-medium capitalize">{{ facetLabel(facet.key) }}</legend>
                <UInputTags
                    v-if="facet.discovery === 'configured-only'"
                    :model-value="
                        facet.options
                            .filter(({ decision }) => decision === 'allow')
                            .map(({ label }) => label)
                    "
                    add-on-blur
                    add-on-paste
                    :placeholder="`Add ${facetLabel(facet.key)}`"
                    :aria-label="`${getCatalogProviderData(provider.providerKey).label} ${facetLabel(facet.key)}`"
                    class="w-full"
                    @update:model-value="emit('setConfiguredValues', pi, fi, $event)"
                />
                <div v-else class="divide-default border-default divide-y rounded-lg border">
                    <div
                        v-for="(option, oi) in facet.options"
                        :key="option.valueKey"
                        role="group"
                        :aria-label="option.label"
                        class="flex items-center gap-3 p-3"
                    >
                        <Icon
                            v-if="option.decision === null"
                            name="mingcute:warning-line"
                            size="18"
                            class="text-warning"
                        />
                        <span class="min-w-0 grow truncate text-sm">{{ option.label }}</span>
                        <UButton
                            v-for="d in decisions"
                            :key="d.value"
                            type="button"
                            :label="d.label"
                            :aria-pressed="option.decision === d.value"
                            size="xs"
                            :color="d.color"
                            :variant="option.decision === d.value ? 'solid' : 'soft'"
                            @click="emit('setDecision', pi, fi, oi, d.value)"
                        />
                    </div>
                </div>
            </fieldset>
        </div>
    </UPageCard>
</template>
