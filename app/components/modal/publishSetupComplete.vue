<script lang="ts" setup>
import confetti from 'canvas-confetti'

const { setupId } = defineProps<{ setupId: Setup['id'] }>()
const emit = defineEmits<{ close: [value?: 'continue'] }>()
const { app } = useAppConfig()
const path = useSetupPath()(setupId)
const link = new URL(path, app.site).toString()
const { data } = await useSetup(setupId)
const { copy, copied, isSupported } = useClipboard({ source: link })

onMounted(() => {
    confetti({ particleCount: 80, spread: 100, origin: { x: 0, y: 0.7 } })
    confetti({ particleCount: 80, spread: 100, origin: { x: 1, y: 0.7 } })
})
</script>

<template>
    <UModal
        :title="$t('modal.publishComplete.title')"
        :close="false"
        :dismissible="false"
        :ui="MODAL_DIALOG_UI"
    >
        <template #body>
            <div v-if="data" class="flex flex-col items-center gap-3">
                <div
                    class="ring-accented flex w-full flex-col items-center gap-2 rounded-lg p-3 ring-1"
                >
                    <NuxtImg
                        v-if="data.images?.length"
                        :src="data.images[0]?.url"
                        :width="data.images[0]?.width ?? 512"
                        :height="data.images[0]?.height ?? 256"
                        format="avif"
                        :alt="data.name"
                        class="max-h-64 w-auto rounded-lg object-contain"
                    />
                    <p class="text-toned text-sm font-bold">{{ data.name }}</p>
                </div>
                <div class="flex items-center gap-1">
                    <NuxtLink
                        :to="link"
                        target="_blank"
                        class="text-muted text-sm leading-none text-nowrap"
                        >{{ link }}</NuxtLink
                    >
                    <UButton
                        v-if="isSupported"
                        :icon="copied ? 'mingcute:check-line' : 'mingcute:copy-2-fill'"
                        variant="ghost"
                        size="sm"
                        @click="copy(link)"
                    />
                </div>
            </div>
        </template>
        <template #footer>
            <div class="grid w-full gap-1 sm:flex">
                <UButton
                    icon="mingcute:add-line"
                    :label="$t('modal.publishComplete.continuePosting')"
                    variant="soft"
                    color="neutral"
                    size="lg"
                    block
                    @click="emit('close', 'continue')"
                />
                <UButton
                    :to="setupId ? path : undefined"
                    :disabled="!setupId"
                    trailing-icon="mingcute:arrow-right-line"
                    :label="$t('modal.publishComplete.viewSetup')"
                    color="neutral"
                    size="lg"
                    block
                    :prefetch="false"
                />
            </div>
        </template>
    </UModal>
</template>
