<script lang="ts" setup>
import { cn } from 'cn'

const compose = useSetupCompose()
const { values, uploads, getImageId, canUseItemPoints } = compose
const imageCount = computed(() => values.value.images.length + uploads.value.length)
const pointCountByImage = computed(() => {
    const counts = new Map<string, number>()
    for (const p of values.value.points) counts.set(p.imageId, (counts.get(p.imageId) ?? 0) + 1)
    return counts
})
const pointCount = (image: string) => pointCountByImage.value.get(getImageId(image)) ?? 0
</script>

<template>
    <UFormField :label="$t('setup.compose.images.title')" :hint="`${imageCount} / 4`">
        <UiFileInput
            :value="[]"
            accept="image/png,image/jpg,image/jpeg,image/webp"
            multiple
            :disabled="imageCount >= 4"
            @value-change="(files) => files.length && compose.processImages(files)"
        >
            <UiFileInputDropzone
                v-slot="{ state: dropState }"
                class="flex flex-wrap items-start gap-3"
            >
                <SortableList
                    v-if="values.images.length"
                    :model-value="values.images"
                    :item-key="getImageId"
                    orientation="grid"
                    class="contents"
                    @update:model-value="compose.reorderImages"
                >
                    <template #default="{ item: image, index, dragProps }">
                        <div class="group flex flex-col gap-1">
                            <div class="relative size-32">
                                <component
                                    :is="canUseItemPoints ? 'button' : 'div'"
                                    :type="canUseItemPoints ? 'button' : undefined"
                                    :aria-label="
                                        canUseItemPoints
                                            ? $t('setup.compose.points.title')
                                            : undefined
                                    "
                                    v-bind="dragProps"
                                    class="image-drag relative size-full cursor-move overflow-clip rounded-lg select-none"
                                    @click="compose.openImagePoints(image)"
                                >
                                    <NuxtImg
                                        :src="image"
                                        :alt="`Setup image ${index + 1}`"
                                        width="256"
                                        height="256"
                                        format="avif"
                                        class="size-full object-cover"
                                    />
                                    <span
                                        v-if="canUseItemPoints"
                                        class="pointer-events-none absolute inset-0 flex items-center justify-center bg-white/30 opacity-0 transition-opacity group-hover:opacity-100 dark:bg-black/30"
                                    >
                                        <Icon
                                            name="mingcute:dots-line"
                                            size="24"
                                            class="text-highlighted"
                                        />
                                    </span>
                                    <span
                                        class="ring-inverted/15 pointer-events-none absolute inset-0 rounded-lg ring-2"
                                    />
                                </component>
                                <UButton
                                    :aria-label="$t('setup.compose.images.remove')"
                                    icon="mingcute:close-line"
                                    color="neutral"
                                    size="xs"
                                    class="absolute top-1.5 right-1.5 rounded-full opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                                    @click.stop="compose.removeImage(index)"
                                />
                            </div>
                            <UButton
                                v-if="canUseItemPoints"
                                :label="String(pointCount(image))"
                                :aria-label="$t('setup.compose.points.title')"
                                icon="mingcute:map-pin-fill"
                                variant="soft"
                                size="xs"
                                :ui="{ leadingIcon: 'size-3.5' }"
                                :class="
                                    cn(
                                        'ml-auto rounded-full px-3',
                                        !pointCount(image) &&
                                            'opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100',
                                    )
                                "
                                @click="compose.openImagePoints(image)"
                            />
                        </div>
                    </template>
                </SortableList>

                <div v-for="upload in uploads" :key="upload.id" class="group flex flex-col gap-1">
                    <div
                        class="bg-muted/40 ring-muted grid size-32 place-items-center rounded-lg ring-1"
                    >
                        <Icon
                            :name="
                                upload.status === 'failed'
                                    ? 'mingcute:warning-fill'
                                    : 'svg-spinners:ring-resize'
                            "
                            size="24"
                            :class="upload.status === 'failed' ? 'text-error' : 'text-muted'"
                        />
                        <span class="text-muted max-w-24 truncate text-xs">{{
                            upload.file.name
                        }}</span>
                    </div>
                    <div class="flex justify-end gap-1">
                        <UButton
                            v-if="upload.status === 'failed'"
                            :aria-label="$t('setup.compose.images.retry')"
                            icon="mingcute:refresh-2-fill"
                            variant="ghost"
                            size="xs"
                            @click="compose.retryUpload(upload.id)"
                        />
                        <UButton
                            :aria-label="$t('cancel')"
                            icon="mingcute:close-line"
                            variant="ghost"
                            size="xs"
                            @click="compose.cancelUpload(upload.id)"
                        />
                    </div>
                </div>

                <UiFileInputTrigger
                    v-if="imageCount < 4"
                    :aria-label="$t('setup.compose.images.add')"
                    :class="
                        cn(
                            'grid size-32 cursor-pointer place-items-center rounded-lg transition-colors',
                            dropState.dragging
                                ? 'bg-elevated ring-accented ring-1'
                                : 'bg-elevated/60 hover:bg-elevated',
                        )
                    "
                >
                    <Icon
                        :name="dropState.dragging ? 'mingcute:download-fill' : 'mingcute:add-line'"
                        size="24"
                        class="text-muted"
                    />
                </UiFileInputTrigger>
            </UiFileInputDropzone>
        </UiFileInput>
    </UFormField>
</template>
