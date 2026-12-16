<script setup lang="ts">
const props = defineProps<{ src: string; alt?: string }>()
const open = defineModel<boolean>('open', { default: false })
let returnFocus: HTMLElement | null = null
const rememberFocus = () =>
    (returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null)
const restoreFocus = (event: Event) => {
    const target = returnFocus
    returnFocus = null
    if (!target?.isConnected) return
    event.preventDefault()
    target.focus({ preventScroll: true })
}
onUnmounted(() => {
    returnFocus = null
})
</script>

<template>
    <UModal
        v-model:open="open"
        fullscreen
        :title="props.alt || $t('imageViewer.title')"
        :content="{ onOpenAutoFocus: rememberFocus, onCloseAutoFocus: restoreFocus }"
        :ui="{ content: 'bg-transparent' }"
    >
        <template #content>
            <img
                :src="props.src"
                :alt="props.alt || ''"
                class="size-full max-h-full max-w-full object-contain"
            />
            <UButton
                type="button"
                icon="mingcute:close-line"
                :aria-label="$t('close')"
                color="neutral"
                variant="solid"
                class="absolute top-4 right-4 rounded-full"
                @click="open = false"
            />
        </template>
    </UModal>
</template>
