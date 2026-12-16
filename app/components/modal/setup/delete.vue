<script setup lang="ts">
const { setupId } = defineProps<{ setupId: Setup['id'] }>()
const emit = defineEmits(['close'])
const localePath = useLocalePath()
const { deleteSetup: deleteSetupAction } = useDeleteSetup(setupId)
const deleteSetup = async () => {
    await deleteSetupAction()
    emit('close')
    navigateTo(localePath({ path: '/' }))
}
</script>

<template>
    <UModal :title="$t('modal.deleteSetup.confirm')" :ui="MODAL_DIALOG_UI">
        <template #body>
            <UAlert
                icon="mingcute:alert-diamond-fill"
                :description="$t('modal.deleteSetup.description')"
                color="warning"
                variant="outline"
            />
        </template>
        <template #footer>
            <UButton
                loading-auto
                :label="$t('delete')"
                color="error"
                variant="subtle"
                size="lg"
                block
                @click="deleteSetup"
            />
        </template>
    </UModal>
</template>
