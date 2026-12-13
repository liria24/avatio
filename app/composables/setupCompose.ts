import {
    createDefaultSetupComposeForm,
    isEmptySetupComposeForm,
    setupDraftContentSchema,
    type SetupComposeForm,
    type SetupDraftContent,
} from '@avatio/core/setups'

import type { ComposeUser } from './setupComposeMetadata'

const createSetupCompose = () => {
    const route = useRoute()
    const router = useRouter()
    const toast = useToast()
    const { t } = useI18n()
    const { user } = useUserSession()
    const { data: itemPointsAccess } = useFetch('/api/me/item-points', {
        key: computed(() => `setup-item-points-${user.value?.id ?? ''}`),
    })
    const canUseItemPoints = computed(() => itemPointsAccess.value?.enabled === true)
    const { switchAccount: switchDeviceAccount } = useDeviceSessions()
    const requestFetch = useRequestFetch()
    const [publishing, switchingAccount, restoring, loadFailed, resolvingConflict] = [
        ref(false),
        ref(false),
        ref(false),
        ref(false),
        ref(false),
    ]
    let loadGeneration = 0
    const editingSetupId = ref<Setup['id'] | null>(null)
    const imageMetadata = shallowRef<Record<string, SetupImageMetadata>>({})
    const itemEntities = ref<Record<string, CatalogItemView>>({})
    const userEntities = ref<Record<string, ComposeUser>>({})
    const itemSearchTerm = ref('')
    const itemScrollTop = ref(0)
    const publishIdempotencyKey = ref(crypto.randomUUID())

    const notifyError = (title: string, description?: string) =>
        toast.add({ icon: 'mingcute:close-line', title, description, color: 'error' })
    const updateRouterQuery = (updates: Record<string, string | undefined>) =>
        void router.replace({ query: { ...route.query, ...updates } })
    const draftController = useSetupDraftController(
        (id) => updateRouterQuery({ draftId: id ?? undefined }),
        canUseItemPoints,
    )
    const { form, values } = useSetupComposeForm((next) => {
        if (restoring.value || publishing.value || switchingAccount.value) return
        loadFailed.value = false
        draftController.schedule(
            { ...next, imageMetadata: getSelectedImageMetadata() },
            editingSetupId.value,
        )
    })

    const entriesCtx = useSetupComposeEntries(
        computed(() => values.value.items),
        (items: SetupComposeForm['items']) => form.setFieldValue('items', items),
        itemEntities,
    )
    const itemSearch = useCatalogItemSearch(entriesCtx.addItem, {
        searchTerm: itemSearchTerm,
        selectedIds: () => values.value.items.map(({ itemId }) => itemId),
        atLimit: () => entriesCtx.totalItemsCount.value >= MAX_ITEMS_PER_SETUP,
    })
    const {
        getSelectedImageMetadata,
        cancelAllUploads,
        removeImage: removeSelectedImage,
        ...imagesCtx
    } = useSetupComposeImages(
        computed(() => values.value.images),
        (images) => form.setFieldValue('images', images),
        imageMetadata,
    )
    const { removeEntryPoints, removeImagePoints, ...pointsCtx } = useSetupComposePoints({
        images: computed(() => values.value.images),
        points: computed(() => values.value.points),
        setPoints: (points) => form.setFieldValue('points', points),
        imageMetadata,
        getImageId: imagesCtx.getImageId,
        isBusy: () => restoring.value || switchingAccount.value || !canUseItemPoints.value,
    })
    const metadataCtx = useSetupComposeMetadata({
        values,
        userEntities,
        setTags: (tags) => form.setFieldValue('tags', tags),
        setCoauthors: (next) => form.setFieldValue('coauthors', next),
    })

    const resetEditorInteractions = () => {
        pointsCtx.closeImagePoints()
        itemSearch.reset()
    }
    watch(() => user.value?.id, resetEditorInteractions, { flush: 'sync' })

    const removeItem = (category: ItemCategory, entryId: string) => {
        removeEntryPoints(entryId)
        entriesCtx.removeItem(category, entryId)
    }
    const removeImage = (index: number) => {
        removeImagePoints(values.value.images[index])
        removeSelectedImage(index)
    }
    const draft = computed(() => ({
        id: draftController.state.id,
        status: loadFailed.value
            ? ('error' as const)
            : restoring.value
              ? ('restoring' as const)
              : draftController.state.status,
    }))
    const changed = computed(() => !isEmptySetupComposeForm(values.value))
    const currentDraftContent = () =>
        setupDraftContentSchema.parse({
            ...values.value,
            imageMetadata: getSelectedImageMetadata(),
        })

    const resetFormOnce = async (content: SetupDraftContent, keepRestoring = false) => {
        resetEditorInteractions()
        restoring.value = true
        imageMetadata.value = buildDraftImageMetadata(content)
        form.reset(normalizeDraftFormValues(content))
        await nextTick()
        if (!keepRestoring) restoring.value = false
    }

    const hydrateDraftReferences = async (
        content: SetupDraftContent,
        options?: { keepRestoring?: boolean; isCurrent?: () => boolean },
    ) => {
        const keepRestoring = options?.keepRestoring ?? false
        const isCurrent = options?.isCurrent ?? (() => true)
        const safe = <T>(promise: Promise<T>, label: string, id: string) =>
            promise.catch((error) => {
                console.error(`Failed to hydrate draft ${label}:`, id, error)
                return null
            })
        const [items, users] = await Promise.all([
            Promise.all(
                content.items.map(({ itemId }) =>
                    safe(
                        requestFetch<CatalogItemView>('/api/items/resolve', {
                            method: 'POST',
                            body: { reference: itemId },
                        }),
                        'item',
                        itemId,
                    ),
                ),
            ),
            Promise.all(
                content.coauthors.map(({ userId, username }) =>
                    safe(requestFetch<ComposeUser>(`/api/users/${username}`), 'coauthor', userId),
                ),
            ),
        ])
        if (!isCurrent()) return false
        draftController.requireOwner()
        itemEntities.value = Object.fromEntries(items.flatMap((i) => (i ? [[i.id, i]] : [])))
        userEntities.value = Object.fromEntries(users.flatMap((u) => (u ? [[u.id, u]] : [])))
        await resetFormOnce(
            {
                ...content,
                items: content.items.map((e, i) => ({ ...e, itemId: items[i]?.id ?? e.itemId })),
            },
            keepRestoring,
        )
        return isCurrent()
    }

    const loadDraft = async (id: string) => {
        const generation = ++loadGeneration
        const isCurrent = () => generation === loadGeneration
        resetEditorInteractions()
        restoring.value = true
        loadFailed.value = false
        cancelAllUploads()
        try {
            await draftController.flush()
            if (!isCurrent()) return
            const draftData = await draftController.load(id)
            if (!isCurrent()) return
            const hydrated = await hydrateDraftReferences(draftData.content, {
                keepRestoring: true,
                isCurrent,
            })
            if (!hydrated || !isCurrent()) return
            editingSetupId.value = draftData.setupId ?? null
            if (draftData.conflict) {
                await draftController.switchSession(draftData.id, draftData.revision, 'conflict')
            } else {
                await draftController.switchSession(draftData.id, draftData.revision)
                if (!isCurrent()) return
                if (draftData.recoveredLocally)
                    draftController.schedule(currentDraftContent(), editingSetupId.value)
            }
            if (!isCurrent()) return
            updateRouterQuery({ draftId: draftData.id, edit: draftData.setupId ?? undefined })
        } catch (error) {
            if (!isCurrent()) return
            loadFailed.value = true
            console.error('Failed to load draft:', error)
            notifyError(t('setup.compose.draftLoadFailed'))
            updateRouterQuery({ draftId: undefined })
        } finally {
            if (isCurrent()) restoring.value = false
        }
    }

    const loadSetup = async (setupId: Setup['id']) => {
        const generation = ++loadGeneration
        const isCurrent = () => generation === loadGeneration
        resetEditorInteractions()
        restoring.value = true
        try {
            const setup = await requestFetch<Setup>(`/api/me/setups/${setupId}`)
            if (!isCurrent()) return
            draftController.requireOwner()
            itemEntities.value = Object.fromEntries(
                setup.entries.map(({ catalogItem }) => [catalogItem.id, catalogItem]),
            )
            userEntities.value = Object.fromEntries(
                (setup.coauthors ?? []).map(({ user }) => [user.id, user]),
            )
            await resetFormOnce(mapSetupToDraftContent(setup), true)
            if (!isCurrent()) return
            editingSetupId.value = setup.id
        } finally {
            if (isCurrent()) restoring.value = false
        }
    }

    const initialize = async (args: { draftId?: string; edit?: Setup['id'] }) => {
        if (args.draftId) return loadDraft(args.draftId)
        if (!args.edit) return
        try {
            const drafts = await requestFetch<SetupDraftSummary[]>('/api/setup-drafts', {
                query: { setupId: args.edit },
            })
            if (drafts[0]) {
                await loadDraft(drafts[0].id)
                toast.add({
                    icon: 'mingcute:back-line',
                    title: t('setup.compose.draftRestored'),
                    color: 'secondary',
                })
                return
            }
            await loadSetup(args.edit)
        } catch (error) {
            console.error('Failed to initialize setup editor:', error)
            notifyError(t('setup.compose.editModeFailed'), t('setup.compose.setupNotFound'))
        }
    }

    const clearForm = async () => {
        const generation = ++loadGeneration
        resetEditorInteractions()
        restoring.value = true
        cancelAllUploads()
        form.reset(createDefaultSetupComposeForm())
        imageMetadata.value = {}
        itemEntities.value = {}
        userEntities.value = {}
        editingSetupId.value = null
        publishIdempotencyKey.value = crypto.randomUUID()
        await nextTick()
        if (generation === loadGeneration) restoring.value = false
        void router.replace({ query: {} })
    }

    const publish = async (): Promise<Setup['id'] | undefined> => {
        if (publishing.value || imagesCtx.imageUploading.value) return
        const isConflict = () => draftController.state.status === 'conflict'
        if (isConflict()) {
            notifyError(t('setup.compose.draftConflict.publishBlocked'))
            return
        }
        publishing.value = true
        try {
            await draftController.flush()
            if (isConflict()) {
                notifyError(t('setup.compose.draftConflict.publishBlocked'))
                return
            }
            draftController.requireOwner()
            const body = buildSetupPublishPayload(
                values.value,
                getSelectedImageMetadata(),
                canUseItemPoints.value,
            )
            if (!setupsInsertSchema.safeParse(body).success) throw new Error('Validation failed')
            const id = editingSetupId.value
            const response = await requestFetch<Setup>(id ? `/api/setups/${id}` : '/api/setups', {
                method: id ? 'PUT' : 'POST',
                headers: id ? undefined : { 'Idempotency-Key': publishIdempotencyKey.value },
                body,
            })
            await draftController.discard().catch((error) => {
                console.warn('Failed to delete draft after publish:', error)
            })
            await clearForm()
            return response.id
        } catch (error) {
            console.error('Failed to publish setup:', error)
            notifyError(
                t(
                    editingSetupId.value
                        ? 'setup.compose.updateFailed'
                        : 'setup.compose.publishFailed',
                ),
            )
        } finally {
            publishing.value = false
        }
    }

    const resolveConflictWithRemote = async () => {
        if (resolvingConflict.value || publishing.value) return
        const generation = ++loadGeneration
        const isCurrent = () => generation === loadGeneration
        resolvingConflict.value = true
        restoring.value = true
        try {
            const remote = await draftController.resolveConflictWithRemote()
            if (!isCurrent()) return
            if (!remote) {
                await clearForm()
                return
            }
            const hydrated = await hydrateDraftReferences(remote.content, {
                keepRestoring: true,
                isCurrent,
            })
            if (!hydrated || !isCurrent()) return
            editingSetupId.value = remote.setupId ?? null
            updateRouterQuery({ draftId: remote.id, edit: remote.setupId ?? undefined })
        } catch (error) {
            if (!isCurrent()) return
            console.error('Failed to resolve conflict with remote draft:', error)
            notifyError(t('setup.compose.draftLoadFailed'))
        } finally {
            if (isCurrent()) restoring.value = false
            resolvingConflict.value = false
        }
    }

    const resolveConflictWithLocal = async () => {
        if (resolvingConflict.value || publishing.value) return
        resolvingConflict.value = true
        try {
            await draftController.resolveConflictWithLocal(
                currentDraftContent(),
                editingSetupId.value,
            )
        } catch (error) {
            console.error('Failed to overwrite remote draft with local edits:', error)
            notifyError(t('setup.compose.draftStatus.error'))
        } finally {
            resolvingConflict.value = false
        }
    }

    const switchPostingAccount = async (target: DeviceSession) => {
        if (
            switchingAccount.value ||
            publishing.value ||
            imagesCtx.imageUploading.value ||
            editingSetupId.value ||
            target.user.id === user.value?.id
        )
            return
        switchingAccount.value = true
        resetEditorInteractions()
        try {
            if (!changed.value) return await switchDeviceAccount(target)
            draftController.schedule(currentDraftContent(), null)
            await draftController.flush()
            if (!['saved', 'restored'].includes(draftController.state.status))
                throw new Error('Draft must be saved before switching accounts.')
            await requestFetch(`/api/setup-drafts/${draftController.state.id}/transfer`, {
                method: 'POST',
                body: {
                    targetSessionToken: target.session.token,
                    expectedRevision: draftController.state.revision,
                },
            })
            await draftController.deleteRecovery(draftController.state.id).catch(() => null)
            reloadNuxtApp({ force: true })
        } catch {
            switchingAccount.value = false
            console.error('Failed to switch setup posting account.')
            notifyError(t('setup.compose.switchAccountFailed'))
        }
    }

    const reset = async () => {
        await draftController.discard()
        await clearForm()
    }

    const {
        data: drafts,
        status: draftsStatus,
        refresh: refreshDrafts,
    } = useFetch<SetupDraftSummary[]>('/api/setup-drafts', {
        key: computed(() => `setup-drafts:${user.value?.id ?? 'anon'}`),
        default: () => [],
        dedupe: 'defer',
    })
    const deleteDrafts = async (ids: string[]) => {
        for (const id of ids) {
            await requestFetch(`/api/setup-drafts/${id}`, { method: 'DELETE' })
            await draftController.deleteRecovery(id).catch(() => null)
        }
        if (ids.includes(draftController.state.id)) await reset()
        await refreshDrafts()
    }

    return {
        ...entriesCtx,
        ...imagesCtx,
        ...pointsCtx,
        ...metadataCtx,
        form,
        values,
        initialize,
        publish,
        reset,
        changed,
        editingSetupId,
        publishing,
        resolvingConflict: readonly(resolvingConflict),
        switchingAccount: readonly(switchingAccount),
        switchPostingAccount,
        draft,
        loadDraft,
        resolveConflictWithRemote,
        resolveConflictWithLocal,
        removeImage,
        removeItem,
        canUseItemPoints,
        itemSearchTerm,
        itemSearch,
        itemScrollTop,
        drafts,
        draftsStatus,
        refreshDrafts,
        deleteDrafts,
    }
}

type SetupComposeContext = ReturnType<typeof createSetupCompose>
const setupComposeKey: InjectionKey<SetupComposeContext> = Symbol('setup-compose')

export const useSetupCompose = () => {
    const existing = inject(setupComposeKey, null)
    if (existing) return existing
    const created = createSetupCompose()
    provide(setupComposeKey, created)
    return created
}
