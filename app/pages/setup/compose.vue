<script lang="ts" setup>
definePageMeta({ auth: 'user', layout: 'compose' })

const route = useRoute()
const overlay = useOverlay()
const { t } = useI18n()
const compose = useSetupCompose()
const {
    values,
    editingSetupId,
    publishing,
    resolvingConflict,
    switchingAccount,
    imageUploading,
    draft,
    pointEditor,
    canUseItemPoints,
    entries,
} = compose

const publishedSetupId = ref<Setup['id'] | null>(null)
const mobilePanel = ref<'details' | 'items'>('details')
const desktop = useMediaQuery('(min-width: 1024px)', { ssrWidth: 1024 })
const publishCompleteModal = usePublishSetupCompleteModal()

const PANEL_BASE =
    'ring ring-inset ring-muted/50 bg-elevated/30 rounded-xl flex flex-col p-4 sm:p-6'
const splitterItems = [
    { slot: 'left', minSize: 30, defaultSize: 40, class: `${PANEL_BASE} gap-8 overflow-y-auto` },
    { slot: 'right', minSize: 30, defaultSize: 60, class: `${PANEL_BASE} gap-4 overflow-hidden` },
]
const mobileTabs = computed(() => [
    {
        label: t('setup.compose.mobile.details'),
        value: 'details',
        icon: 'mingcute:edit-3-fill',
        slot: 'details' as const,
        ui: { content: 'flex flex-col gap-8' },
    },
    {
        label: t('setup.compose.mobile.items'),
        value: 'items',
        icon: 'mingcute:package-2-fill',
        slot: 'items' as const,
        ui: { content: 'flex min-h-[60vh] flex-col gap-4' },
    },
])
const mobileTabsUi = {
    root: 'min-h-0 grow items-stretch gap-4',
    list: 'grid grid-cols-2 gap-2 bg-transparent p-0',
    indicator: 'hidden',
    trigger:
        'data-[state=active]:bg-primary data-[state=inactive]:bg-primary/10 data-[state=inactive]:text-primary hover:data-[state=inactive]:bg-primary/15',
    content: 'grow rounded-xl p-1 data-[state=inactive]:hidden',
}
const STATUS_META = {
    restoring: ['svg-spinners:ring-resize', 'primary'],
    restored: ['mingcute:refresh-2-fill', 'primary'],
    unsaved: ['mingcute:edit-3-fill', 'warning'],
    saving: ['svg-spinners:ring-resize', 'primary'],
    saved: ['mingcute:check-line', 'success'],
    error: ['mingcute:close-line', 'error'],
    offline: ['mingcute:wifi-off-line', 'warning'],
    conflict: ['mingcute:warning-fill', 'error'],
} as const
const statusBadge = computed(() => {
    const s = draft.value.status
    if (s === 'new') return null
    const [icon, color] = STATUS_META[s]
    return {
        icon,
        color,
        label: t(`setup.compose.draftStatus.${s}`),
        variant: 'soft' as const,
        ui: { label: 'text-toned' },
    }
})

const onSubmit = async () => {
    const setupId = await compose.publish()
    if (!setupId) return
    publishedSetupId.value = setupId
    if ((await publishCompleteModal.open({ setupId })) === 'continue') publishedSetupId.value = null
}

onBeforeRouteLeave((_to, _from, next) => {
    if (
        compose.changed.value &&
        !publishedSetupId.value &&
        !['saved', 'restored'].includes(draft.value.status)
    )
        return next(!import.meta.client || window.confirm(t('setup.compose.confirmLeave')))
    overlay.closeAll()
    return next(true)
})

useSeo({
    title: t(editingSetupId.value ? 'setup.compose.editTitle' : 'setup.compose.title'),
    description: t(
        editingSetupId.value ? 'setup.compose.seoEditDescription' : 'setup.compose.seoDescription',
    ),
})

const q = (v: unknown) => (Array.isArray(v) ? v[0]?.toString() : v ? String(v) : undefined)
await compose.initialize({ draftId: q(route.query.draftId), edit: q(route.query.edit) })
</script>

<template>
    <ModalSetupImagePoints
        v-if="canUseItemPoints && pointEditor"
        :key="pointEditor.id"
        :open="true"
        :image-id="pointEditor.id"
        :image-url="pointEditor.url"
        :width="pointEditor.width"
        :height="pointEditor.height"
        :placing-entry-id="pointEditor.placingEntryId"
        :entries
        :points="values.points.filter((p) => p.imageId === pointEditor?.id)"
        :total-points="values.points.length"
        @update:open="compose.closeImagePoints"
        @update:points="compose.updateImagePoints(pointEditor.id, $event)"
    >
        <template #save-status>
            <UBadge v-if="statusBadge" v-bind="statusBadge" data-testid="point-draft-status" />
        </template>
    </ModalSetupImagePoints>

    <UForm
        :state="values"
        :inert="switchingAccount"
        :aria-busy="switchingAccount"
        class="flex min-h-dvh flex-col items-center gap-5 p-6"
        @submit="onSubmit"
    >
        <header class="flex w-full flex-wrap items-center gap-4">
            <NuxtLinkLocale :to="{ path: '/' }">
                <AppLogo class="-mt-1.5 w-20 sm:w-24" aria-label="Avatio" />
            </NuxtLinkLocale>
            <h1 class="text-2xl font-bold">
                {{ $t(editingSetupId ? 'setup.compose.editTitle' : 'setup.compose.title') }}
            </h1>
            <div
                class="flex w-full flex-wrap items-center justify-end gap-2 sm:ml-auto sm:w-auto sm:gap-3"
            >
                <SetupsComposeDraftsModal
                    :referenced-draft-id="draft.status === 'new' ? undefined : draft.id"
                    @load="compose.loadDraft($event)"
                >
                    <UButton
                        :label="$t('setup.compose.draftButton')"
                        icon="mingcute:circle-dash-fill"
                        color="neutral"
                        variant="subtle"
                        size="sm"
                        :disabled="switchingAccount"
                        class="rounded-full"
                    />
                </SetupsComposeDraftsModal>
                <UBadge
                    v-if="statusBadge"
                    v-bind="statusBadge"
                    class="rounded-full px-3"
                    data-testid="draft-status"
                />
                <UButton
                    type="submit"
                    :label="
                        $t(
                            editingSetupId
                                ? 'setup.compose.updateButton'
                                : 'setup.compose.publishButton',
                        )
                    "
                    icon="mingcute:upload-fill"
                    color="neutral"
                    :loading="publishing || switchingAccount"
                    :disabled="imageUploading || switchingAccount || draft.status === 'conflict'"
                    :ui="{ leadingIcon: 'size-5' }"
                    class="rounded-full px-4 py-2.5 sm:px-12"
                />
            </div>
        </header>

        <UAlert
            v-if="draft.status === 'conflict'"
            color="warning"
            variant="subtle"
            icon="mingcute:warning-fill"
            :title="$t('setup.compose.draftConflict.title')"
            :description="$t('setup.compose.draftConflict.description')"
            class="w-full"
            data-testid="draft-conflict-alert"
        >
            <template #actions>
                <UButton
                    :label="$t('setup.compose.draftConflict.loadRemote')"
                    size="xs"
                    color="neutral"
                    variant="solid"
                    :disabled="resolvingConflict"
                    @click="compose.resolveConflictWithRemote()"
                />
                <UButton
                    :label="$t('setup.compose.draftConflict.overwriteWithLocal')"
                    size="xs"
                    color="warning"
                    variant="outline"
                    :loading="resolvingConflict"
                    @click="compose.resolveConflictWithLocal()"
                />
            </template>
        </UAlert>

        <main class="flex min-h-0 w-full grow flex-col gap-6 px-1">
            <USplitter
                v-if="desktop"
                id="splitter-items"
                :items="splitterItems"
                class="min-h-0 grow"
            >
                <template #left><SetupsComposeDetails /></template>
                <template #right><SetupsComposeItems /></template>
            </USplitter>
            <UTabs
                v-else
                :model-value="mobilePanel"
                :items="mobileTabs"
                :unmount-on-hide="false"
                activation-mode="manual"
                :ui="mobileTabsUi"
                @update:model-value="(v) => (v === 'details' || v === 'items') && (mobilePanel = v)"
            >
                <template #details><SetupsComposeDetails /></template>
                <template #items><SetupsComposeItems /></template>
            </UTabs>
        </main>
    </UForm>
</template>
