<script lang="ts" setup>
const props = defineProps<{ itemId: string; current: string; onSuccess?: () => void }>()
const emit = defineEmits(['close'])
const { changeItemNiceName: changeItemNiceNameAction } = useAdmin()
const input = ref('')
watch(
    () => props.current,
    (current) => (input.value = current),
    { immediate: true },
)

const changeItemNiceName = () =>
    changeItemNiceNameAction({
        itemId: props.itemId,
        displayNameOverride: input.value,
        onSuccess: () => {
            props.onSuccess?.()
            emit('close')
            input.value = ''
        },
    })
</script>

<template>
    <UModal :title="$t('admin.modal.changeItemNiceName.title')">
        <template #body>
            <UFormField :label="$t('admin.modal.changeItemNiceName.newName')">
                <UInput v-model="input" class="w-full" />
            </UFormField>
        </template>
        <template #footer>
            <div class="flex w-full justify-end">
                <UButton
                    loading-auto
                    :label="$t('admin.modal.changeItemNiceName.button')"
                    color="neutral"
                    @click="changeItemNiceName()"
                />
            </div>
        </template>
    </UModal>
</template>
