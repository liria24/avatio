<script lang="ts" setup>
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ referencedDraftId?: string }>()
const emit = defineEmits(['load'])

const { locale } = useI18n()
const { drafts, draftsStatus, refreshDrafts, deleteDrafts: deleteDraftsApi } = useSetupCompose()
const deleteMode = ref(false)
const selectedDrafts = ref<string[]>([])
const deleting = ref(false)

const [DefineDraftRow, ReuseDraftRow] = createReusableTemplate<{
    name?: string | null
    description?: string | null
    updatedAt: string | Date
    itemCount: number
    editing?: boolean
    padded?: boolean
}>()

const checkboxItems = computed(() =>
    drafts.value.map((d) => ({
        value: d.id,
        label: d.name,
        description: d.description || undefined,
        itemCount: d.itemCount,
        updatedAt: d.updatedAt,
    })),
)

const deleteDrafts = async () => {
    if (!selectedDrafts.value.length) return
    deleting.value = true
    try {
        await deleteDraftsApi(selectedDrafts.value)
    } finally {
        selectedDrafts.value = []
        deleting.value = false
    }
}

watch(open, (v) => {
    if (!v) return
    deleteMode.value = false
    refreshDrafts()
})
watch(deleteMode, (v) => {
    if (v) selectedDrafts.value = []
})
</script>

<template>
    <DefineDraftRow v-slot="{ name, description, updatedAt, itemCount, editing, padded }">
        <div class="flex w-full items-start gap-1" :class="padded && 'p-1'">
            <div class="flex grow flex-col gap-1">
                <div class="flex items-center gap-1.5">
                    <span
                        v-if="editing"
                        class="ring-muted text-muted flex rounded-full px-2.5 pt-1 pb-1.5 text-xs leading-none ring-1"
                        >{{ $t('setup.viewer.editing') }}</span
                    >
                    <span :data-notitle="!name" class="data-[notitle=true]:text-dimmed text-left">{{
                        name || $t('setup.viewer.untitled')
                    }}</span>
                </div>
                <p v-if="description" class="text-muted line-clamp-2 text-left text-xs break-all">
                    {{ description }}
                </p>
            </div>
            <div class="flex flex-col items-end gap-1.5">
                <NuxtTime
                    :datetime="updatedAt"
                    relative
                    :locale
                    class="text-muted text-xs text-nowrap"
                />
                <div class="text-muted flex items-center gap-1">
                    <Icon name="mingcute:package-2-fill" size="16" />
                    <span class="font-mono text-xs">{{ itemCount }}</span>
                </div>
            </div>
        </div>
    </DefineDraftRow>

    <UModal
        v-model:open="open"
        :title="$t('setup.compose.drafts.title')"
        :description="$t('setup.compose.draftsDescription', { maxSetupDrafts: MAX_SETUP_DRAFTS })"
    >
        <slot />
        <template #body>
            <div class="flex w-full flex-col gap-2">
                <div class="flex w-full items-center gap-2">
                    <UBadge
                        v-if="draftsStatus === 'pending'"
                        icon="svg-spinners:ring-resize"
                        :label="$t('setup.compose.drafts.loading')"
                        variant="soft"
                    />
                    <span
                        class="text-muted grow py-1 pr-1 text-right font-mono text-sm leading-none text-nowrap"
                        >{{ drafts.length }} / 32</span
                    >
                </div>
                <UAlert
                    v-if="drafts.length >= 32"
                    :title="$t('setup.compose.drafts.limitReached')"
                    :description="$t('setup.compose.drafts.limitReachedDescription')"
                    variant="subtle"
                    color="neutral"
                />
                <UCheckboxGroup
                    v-if="deleteMode"
                    v-model="selectedDrafts"
                    :items="checkboxItems"
                    variant="table"
                    color="neutral"
                    :ui="{ item: 'py-2' }"
                >
                    <template #label="{ item }">
                        <ReuseDraftRow
                            :name="item.label"
                            :description="item.description"
                            :updated-at="item.updatedAt"
                            :item-count="item.itemCount"
                        />
                    </template>
                    <template #description><span /></template>
                </UCheckboxGroup>
                <UFieldGroup v-else-if="drafts.length" orientation="vertical">
                    <UButton
                        v-for="draft in drafts"
                        :key="draft.id"
                        variant="outline"
                        color="neutral"
                        @click="
                            emit('load', draft.id);
                            open = false
                        "
                    >
                        <ReuseDraftRow
                            :name="draft.name"
                            :description="draft.description"
                            :updated-at="draft.updatedAt"
                            :item-count="draft.itemCount"
                            :editing="draft.id === props.referencedDraftId"
                            padded
                        />
                    </UButton>
                </UFieldGroup>
                <p v-else class="text-muted py-8 text-center text-sm">
                    {{ $t('setup.compose.drafts.empty') }}
                </p>
            </div>
        </template>
        <template v-if="drafts.length" #footer>
            <div v-if="deleteMode" class="flex w-full justify-between">
                <UButton
                    icon="mingcute:arrow-left-line"
                    :label="$t('setup.compose.drafts.back')"
                    variant="ghost"
                    size="lg"
                    @click="deleteMode = false"
                />
                <UButton
                    :disabled="!selectedDrafts.length"
                    :loading="deleting"
                    icon="mingcute:delete-2-fill"
                    :label="$t('delete')"
                    variant="subtle"
                    color="neutral"
                    size="lg"
                    @click="deleteDrafts"
                />
            </div>
            <div v-else class="flex w-full justify-end">
                <UButton
                    :label="$t('setup.compose.drafts.delete')"
                    variant="ghost"
                    color="neutral"
                    size="lg"
                    @click="deleteMode = true"
                />
            </div>
        </template>
    </UModal>
</template>
