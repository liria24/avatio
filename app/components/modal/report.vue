<script lang="ts" setup>
const props = defineProps<{
    type: 'item' | 'setup' | 'user'
    itemId?: CatalogItemView['id']
    setupId?: Setup['id']
    userId?: User['id']
}>()
const emit = defineEmits(['close'])
const { t } = useI18n()

const { schema, state, submit } =
    props.type === 'item'
        ? useItemReport(props.itemId!)
        : props.type === 'setup'
          ? useSetupReport(props.setupId!)
          : useUserReport(props.userId!)

const reasonKeys =
    props.type === 'item'
        ? (['nameError', 'irrelevant', 'other'] as const)
        : (['spam', 'hate', 'infringe', 'badImage', 'other'] as const)
const reasonItems = computed(() =>
    reasonKeys.map((value) => ({
        label: t(`modal.report.${props.type}.reasons.${value}.label`),
        description: t(`modal.report.${props.type}.reasons.${value}.description`),
        value: value as string,
    })),
)
const onSubmit = async () => {
    if (await submit()) emit('close')
}
</script>

<template>
    <UModal
        :title="$t(`modal.report.${props.type}.title`)"
        :ui="{ ...MODAL_DIALOG_UI, body: 'p-4 sm:p-4 scroll-mask-y' }"
    >
        <slot />
        <template #body>
            <UForm
                :state
                :schema
                class="flex w-full flex-col items-center gap-4"
                @submit="onSubmit"
            >
                <UFormField
                    name="reportReason"
                    :label="$t(`modal.report.${props.type}.reason`)"
                    class="w-full"
                >
                    <UCheckboxGroup
                        v-model="state.reportReason"
                        variant="table"
                        :items="reasonItems"
                        class="w-full"
                    />
                </UFormField>
                <UFormField
                    name="comment"
                    :label="$t(`modal.report.${props.type}.comment`)"
                    class="w-full"
                >
                    <UTextarea
                        v-model="state.comment"
                        autoresize
                        :placeholder="$t(`modal.report.${props.type}.commentPlaceholder`)"
                        class="w-full"
                    />
                    <template #hint>
                        <UTooltip
                            :text="$t('modal.markdownSupported')"
                            :content="{ side: 'top' }"
                            :delay-duration="50"
                        >
                            <Icon
                                name="mingcute:markdown-fill"
                                size="20"
                                class="text-dimmed -my-1 mr-0.5"
                            />
                        </UTooltip>
                    </template>
                </UFormField>
            </UForm>
        </template>
        <template #footer>
            <div class="flex w-full justify-end">
                <UButton
                    loading-auto
                    :label="$t('report')"
                    color="neutral"
                    size="lg"
                    @click="onSubmit()"
                />
            </div>
        </template>
    </UModal>
</template>
