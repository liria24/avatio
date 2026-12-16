<script lang="ts" setup>
const { coauthors, addCoauthor, removeCoauthor, setCoauthors, updateCoauthorNote } =
    useSetupCompose()
const { t } = useI18n()
const root = useTemplateRef<HTMLElement>('root')
const adding = ref(false)
const addedId = ref<string>()
const announcement = ref('')

const moveCoauthor = (index: number, dir: -1 | 1) => {
    const next = [...coauthors.value]
    const to = index + dir
    const c = next[index]
    if (!c || to < 0 || to >= next.length) return
    next.splice(to, 0, next.splice(index, 1)[0]!)
    setCoauthors(next)
    announcement.value = t('reorder.position', {
        name: c.user.name,
        position: to + 1,
        count: next.length,
    })
}
const remove = async (index: number) => {
    const c = coauthors.value[index]
    if (!c) return
    removeCoauthor(c.userId)
    await nextTick()
    const next = coauthors.value[Math.min(index, coauthors.value.length - 1)]
    const sel = next
        ? `[data-coauthor-id="${CSS.escape(next.userId)}"] [data-remove]`
        : '[data-add-coauthor]'
    root.value?.querySelector<HTMLElement>(sel)?.focus()
    announcement.value = t('dynamicFields.removed', { name: c.user.name })
}
const add = (user: Serialized<User>) => {
    if (coauthors.value.length >= 8) return
    const exists = coauthors.value.some(({ userId }) => userId === user.id)
    addCoauthor(user)
    if (!exists && coauthors.value.some(({ userId }) => userId === user.id)) {
        addedId.value = user.id
        adding.value = false
    }
}
const focusAdded = (e: Event) => {
    if (!addedId.value) return
    const input = root.value?.querySelector<HTMLInputElement>(
        `[data-coauthor-id="${CSS.escape(addedId.value)}"] input`,
    )
    addedId.value = undefined
    if (!input) return
    e.preventDefault()
    input.focus()
}
</script>

<template>
    <fieldset ref="root" class="min-w-0">
        <legend class="text-default mb-1 block text-sm font-medium">
            {{ $t('setup.compose.coauthors.title') }}
        </legend>
        <p role="status" aria-live="polite" aria-atomic="true" class="sr-only">
            {{ announcement }}
        </p>
        <div class="flex flex-col gap-2">
            <SortableList
                :model-value="coauthors"
                :item-key="(c) => `coauthor-${c.userId}`"
                class="flex h-full w-full flex-col gap-2 empty:hidden"
                @update:model-value="setCoauthors"
            >
                <template #default="{ item: c, index, dragProps }">
                    <div
                        :data-coauthor-id="c.userId"
                        role="group"
                        :aria-label="c.user.name"
                        class="ring-accented flex items-stretch gap-2 rounded-md p-2 ring-1"
                    >
                        <div
                            aria-hidden="true"
                            v-bind="dragProps"
                            class="draggable hover:bg-elevated grid cursor-move rounded-md px-1 py-2 transition-colors"
                        >
                            <Icon
                                name="mingcute:dots-fill"
                                size="18"
                                class="text-muted shrink-0 self-center"
                            />
                        </div>
                        <div class="flex grow flex-col gap-2">
                            <div class="flex items-center gap-2">
                                <UAvatar
                                    :src="c.user.image || undefined"
                                    :alt="c.user.name || 'User'"
                                    icon="mingcute:user-3-fill"
                                    size="xs"
                                />
                                <span class="text-toned grow text-xs">{{ c.user.name }}</span>
                                <UButton
                                    :aria-label="$t('dynamicFields.remove', { name: c.user.name })"
                                    data-remove
                                    icon="mingcute:close-line"
                                    variant="ghost"
                                    size="xs"
                                    @click="remove(index)"
                                />
                                <ReorderControls
                                    :name="c.user.name"
                                    :index
                                    :count="coauthors.length"
                                    @move="moveCoauthor(index, $event)"
                                />
                            </div>
                            <UInput
                                :model-value="c.note"
                                :placeholder="$t('setup.compose.coauthors.note')"
                                :aria-label="$t('dynamicFields.noteFor', { name: c.user.name })"
                                :maxlength="140"
                                size="sm"
                                @update:model-value="updateCoauthorNote(c.userId, $event)"
                            />
                        </div>
                    </div>
                </template>
            </SortableList>

            <UPopover
                v-model:open="adding"
                :content="{ side: 'right', align: 'start', onCloseAutoFocus: focusAdded }"
            >
                <UButton
                    data-add-coauthor
                    :aria-label="$t('setup.compose.coauthors.placeholder')"
                    icon="mingcute:add-line"
                    :label="
                        coauthors.length ? undefined : $t('setup.compose.coauthors.placeholder')
                    "
                    :disabled="coauthors.length >= 8"
                    variant="soft"
                    color="neutral"
                    block
                />
                <template #content><CommandPaletteUserSearch @select="add" /></template>
            </UPopover>
        </div>
    </fieldset>
</template>
