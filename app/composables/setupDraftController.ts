import { setupDraftContentSchema, type SetupDraftContent } from '@avatio/core/setups'
import type { Ref } from 'vue'

const DEBOUNCE_MS = 2000
const RECOVERY_DEBOUNCE_MS = 400
const getStatus = (error: unknown) => (error as { statusCode?: number } | undefined)?.statusCode

export const useSetupDraftController = (
    onDraftId: (id: string | null) => void,
    canUseItemPoints?: Readonly<Ref<boolean>>,
) => {
    const { user } = useUserSession()
    let ownerId = user.value?.id
    const requestFetch = useRequestFetch()
    const requireOwner = () => {
        ownerId ??= user.value?.id
        if (!ownerId || user.value?.id !== ownerId) throw new Error('Draft owner changed.')
        return ownerId
    }
    const state = reactive<SetupDraftWriterState>({
        id: crypto.randomUUID(),
        revision: 0,
        status: 'new',
    })
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    let recoveryTimer: ReturnType<typeof setTimeout> | null = null
    let pendingRecovery: SetupDraftRecoveryRecord | null = null
    let latest: { content: SetupDraftContent; setupId: string | null } | null = null

    const clearPending = () => {
        if (debounceTimer) clearTimeout(debounceTimer)
        if (recoveryTimer) clearTimeout(recoveryTimer)
        debounceTimer = recoveryTimer = pendingRecovery = latest = null
    }
    const flushRecovery = () => {
        if (recoveryTimer) clearTimeout(recoveryTimer)
        recoveryTimer = null
        const record = pendingRecovery
        pendingRecovery = null
        return record ? saveSetupDraftRecovery(record).catch(() => null) : undefined
    }

    const transport: SetupDraftTransport = {
        async put({ id, ...body }) {
            const owner = requireOwner()
            const includePoints = canUseItemPoints?.value ?? true
            const { points: _points, ...withoutPoints } = body.content
            const result = await requestFetch<{ revision: number } | null>(
                `/api/setup-drafts/${id}`,
                {
                    method: 'PUT',
                    body: { ...body, content: includePoints ? body.content : withoutPoints },
                },
            )
            await flushRecovery()
            await acknowledgeSetupDraftRecovery(owner, id, result?.revision ?? 0, {
                ...body,
                content: includePoints ? body.content : { ...body.content, points: [] },
            }).catch(() => null)
            return result
        },
        async delete(id) {
            requireOwner()
            try {
                await requestFetch(`/api/setup-drafts/${id}`, { method: 'DELETE' })
            } catch (error) {
                if (getStatus(error) !== 404) throw error
            }
        },
        isConflict: (error) => user.value?.id !== ownerId || getStatus(error) === 409,
        isOffline: () => import.meta.client && !navigator.onLine,
    }
    const writer = new SetupDraftWriter(
        transport,
        (next) => {
            Object.assign(state, next, latest ? { status: 'unsaved' } : {})
            onDraftId(state.status === 'new' ? null : state.id)
        },
        undefined,
        { ...state },
    )

    const flushLatest = () => {
        if (!latest) return
        const snapshot = latest
        latest = null
        writer.queue(snapshot.content, snapshot.setupId)
    }

    const schedule = (content: SetupDraftContent, setupId: string | null) => {
        const owner = requireOwner()
        latest = { content: structuredClone(content), setupId }
        onDraftId(state.id)
        pendingRecovery = {
            ownerId: owner,
            id: state.id,
            revision: state.revision,
            setupId,
            content: latest.content,
            updatedAt: Date.now(),
        }
        if (recoveryTimer) clearTimeout(recoveryTimer)
        recoveryTimer = setTimeout(() => void flushRecovery(), RECOVERY_DEBOUNCE_MS)
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => {
            debounceTimer = null
            flushLatest()
        }, DEBOUNCE_MS)
        state.status = 'unsaved'
    }

    const flush = async () => {
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = null
        const recoveryWrite = flushRecovery()
        flushLatest()
        await Promise.all([recoveryWrite, writer.flush()])
    }
    const switchSession = async (id: string, revision: number) => {
        clearPending()
        await writer.switchSession(id, revision)
    }
    const discard = async () => {
        clearPending()
        const id = state.id
        await writer.discard()
        await deleteSetupDraftRecovery(requireOwner(), id).catch(() => null)
    }

    const onPageHide = () => void flushRecovery()
    if (import.meta.client) window.addEventListener('pagehide', onPageHide)
    if (getCurrentScope())
        onScopeDispose(() => {
            if (import.meta.client) window.removeEventListener('pagehide', onPageHide)
            clearPending()
            writer.cancel()
        })

    const loadRecovery = async (id: string) => {
        const record = await loadSetupDraftRecovery(requireOwner(), id).catch(() => null)
        requireOwner()
        return record
    }

    const load = async (id: string): Promise<SetupDraft & { recoveredLocally?: true }> => {
        requireOwner()
        let remote: SetupDraft | null = null
        let failure: unknown
        try {
            remote = await requestFetch<SetupDraft>(`/api/setup-drafts/${id}`)
        } catch (error) {
            const status = getStatus(error)
            if (status && status < 500 && status !== 404) throw error
            failure = error
        }
        const local = await loadRecovery(id)
        if (remote && (!local || matchesSetupDraftRecovery(local, remote))) return remote
        if (local && (getStatus(failure) !== 404 || local.revision === 0))
            return {
                id: local.id,
                revision: local.revision,
                setupId: local.setupId,
                content: setupDraftContentSchema.parse(local.content),
                createdAt: new Date(local.updatedAt),
                updatedAt: new Date(local.updatedAt),
                recoveredLocally: true,
            }
        throw failure ?? new Error('Draft not found.')
    }

    return {
        state: readonly(state),
        schedule,
        flush,
        switchSession,
        discard,
        load,
        loadRecovery,
        deleteRecovery: (id: string) => deleteSetupDraftRecovery(requireOwner(), id),
        requireOwner,
    }
}
