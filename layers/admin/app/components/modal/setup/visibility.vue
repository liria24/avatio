<script setup lang="ts">
const props = defineProps<{
    mode: 'hide' | 'unhide'
    setupId: Setup['id']
    onSuccess?: () => void
}>()
const emit = defineEmits(['close'])
const { t } = useI18n()
const { user } = useUserSession()
const toast = useToast()
const { hideSetup, unhideSetup } = useAdmin()
const hideReason = ref('')
const key = computed(() => (props.mode === 'hide' ? 'hideSetup' : 'unhideSetup'))

const submit = async () => {
    if (user.value?.role !== 'admin')
        return toast.add({
            title: t('errors.unauthorized'),
            description: t('errors.adminRequired'),
            color: 'error',
        })
    const onSuccess = () => {
        props.onSuccess?.()
        hideReason.value = ''
        emit('close')
    }
    if (props.mode === 'hide')
        await hideSetup({ setupId: props.setupId, hideReason: hideReason.value, onSuccess })
    else await unhideSetup({ setupId: props.setupId, onSuccess })
}
</script>

<template>
    <UModal :title="$t(`admin.modal.${key}.title`)">
        <template #body>
            <div class="flex flex-col gap-2">
                <UAlert
                    :icon="mode === 'hide' ? 'mingcute:eye-close-fill' : 'mingcute:eye-2-fill'"
                    :title="$t(`admin.modal.${key}.adminNote`)"
                    :description="$t(`admin.modal.${key}.description`)"
                    :color="mode === 'hide' ? 'warning' : 'info'"
                    variant="subtle"
                />
                <UFormField
                    v-if="mode === 'hide'"
                    :label="$t('admin.modal.hideSetup.reason')"
                    required
                >
                    <UTextarea v-model="hideReason" autoresize class="w-full" />
                </UFormField>
            </div>
        </template>
        <template #footer>
            <UButton
                :disabled="mode === 'hide' && !hideReason.length"
                :label="$t(`admin.modal.${key}.button`)"
                color="neutral"
                size="lg"
                block
                @click="submit"
            />
        </template>
    </UModal>
</template>
