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
    const conflictRemote = ref<SetupDraft | null>(null)
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    let recoveryTimer: ReturnType<typeof setTimeout> | null = null
    let pendingRecovery: SetupDraftRecoveryRecord | null = null
    let recoveryInFlight: Promise<unknown> | null = null
    let latest: { content: SetupDraftContent; setupId: string | null } | null = null

    const clearPending = () => {
        if (debounceTimer) clearTimeout(debounceTimer)
        if (recoveryTimer) clearTimeout(recoveryTimer)
        debounceTimer = recoveryTimer = pendingRecovery = latest = null
    }
    const flushRecovery = async () => {
        if (recoveryTimer) clearTimeout(recoveryTimer)
        recoveryTimer = null
        const record = pendingRecovery
        pendingRecovery = null
        const inFlight = recoveryInFlight
        if (!record) {
            await inFlight
            return
        }
        const nextWrite = (inFlight ?? Promise.resolve()).then(() =>
            saveSetupDraftRecovery(record).catch(() => null),
        )
        recoveryInFlight = nextWrite.finally(() => {
            if (recoveryInFlight === nextWrite) recoveryInFlight = null
        })
        await nextWrite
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
        async delete(id, expectedRevision) {
            requireOwner()
            try {
                await requestFetch(`/api/setup-drafts/${id}`, {
                    method: 'DELETE',
                    ...(expectedRevision !== undefined ? { query: { expectedRevision } } : {}),
                })
            } catch (error) {
                if (getStatus(error) !== 404) throw error
            }
        },
        isConflict: (error) => user.value?.id !== ownerId || getStatus(error) === 409,
        isOffline: () => import.meta.client && !navigator.onLine,
        isRetryable: (error) => {
            const status = getStatus(error)
            return !status || status === 408 || status === 429 || status >= 500
        },
    }
    const writer = new SetupDraftWriter(
        transport,
        (next) => {
            Object.assign(
                state,
                next,
                latest && next.status !== 'conflict' ? { status: 'unsaved' } : {},
            )
            onDraftId(state.status === 'new' ? null : state.id)
        },
        undefined,
        { ...state },
    )

    const flushLatest = () => {
        if (!latest || state.status === 'conflict') return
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
        if (state.status === 'conflict') {
            if (debounceTimer) clearTimeout(debounceTimer)
            debounceTimer = null
            return
        }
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
        if (state.status === 'conflict') {
            await recoveryWrite
            return
        }
        flushLatest()
        await Promise.all([recoveryWrite, writer.flush()])
    }
    const switchSession = async (
        id: string,
        revision: number,
        status: SetupDraftSaveStatus = 'restored',
    ) => {
        clearPending()
        if (status !== 'conflict') conflictRemote.value = null
        await writer.switchSession(id, revision, status)
    }
    const discard = async () => {
        clearPending()
        conflictRemote.value = null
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

    const load = async (
        id: string,
    ): Promise<SetupDraft & { recoveredLocally?: true; conflict?: true }> => {
        requireOwner()
        conflictRemote.value = null
        let remote: SetupDraft | null = null
        let failure: unknown
        try {
            remote = await requestFetch<SetupDraft>(`/api/setup-drafts/${id}`)
        } catch (error) {
            const status = getStatus(error)
            if (status && status < 500 && status !== 404) throw error
            failure = error
        }
        const rawLocal = await loadRecovery(id)
        let local: SetupDraftRecoveryRecord | null = null
        let parsedLocalContent: SetupDraftContent | null = null
        if (rawLocal) {
            const parsed = setupDraftContentSchema.safeParse(rawLocal.content)
            if (parsed.success) {
                local = rawLocal
                parsedLocalContent = parsed.data
            } else {
                await deleteSetupDraftRecovery(requireOwner(), id).catch(() => null)
            }
        }

        if (remote) {
            if (!local || matchesSetupDraftRecovery(local, remote)) return remote
            if (remote.revision > local.revision) {
                conflictRemote.value = remote
                return {
                    id: local.id,
                    revision: local.revision,
                    setupId: local.setupId,
                    content: parsedLocalContent!,
                    createdAt: new Date(local.updatedAt),
                    updatedAt: new Date(local.updatedAt),
                    conflict: true,
                }
            }
            return {
                id: local.id,
                revision: local.revision,
                setupId: local.setupId,
                content: parsedLocalContent!,
                createdAt: new Date(local.updatedAt),
                updatedAt: new Date(local.updatedAt),
                recoveredLocally: true,
            }
        }
        if (local && (getStatus(failure) !== 404 || local.revision === 0))
            return {
                id: local.id,
                revision: local.revision,
                setupId: local.setupId,
                content: parsedLocalContent!,
                createdAt: new Date(local.updatedAt),
                updatedAt: new Date(local.updatedAt),
                recoveredLocally: true,
            }
        throw failure ?? new Error('Draft not found.')
    }

    const fetchRemoteDraft = async (id: string) => {
        try {
            return await requestFetch<SetupDraft>(`/api/setup-drafts/${id}`)
        } catch (error) {
            if (getStatus(error) === 404) return null
            throw error
        }
    }

    const resolveConflictWithRemote = async (): Promise<SetupDraft | null> => {
        const owner = requireOwner()
        const id = state.id
        const remote = conflictRemote.value ?? (await fetchRemoteDraft(id))
        if (!remote) {
            await switchSession(id, 0, 'new')
            await deleteSetupDraftRecovery(owner, id).catch(() => null)
            return null
        }
        await switchSession(remote.id, remote.revision, 'restored')
        await deleteSetupDraftRecovery(owner, remote.id).catch(() => null)
        return remote
    }

    const resolveConflictWithLocal = async (content: SetupDraftContent, setupId: string | null) => {
        requireOwner()
        const id = state.id
        const remote = await fetchRemoteDraft(id)
        const nextRevision = remote?.revision ?? 0
        await switchSession(id, nextRevision, 'unsaved')
        schedule(content, setupId)
        await flush()
    }

    return {
        state: readonly(state),
        conflictRemote: readonly(conflictRemote),
        schedule,
        flush,
        switchSession,
        discard,
        load,
        loadRecovery,
        deleteRecovery: (id: string) => deleteSetupDraftRecovery(requireOwner(), id),
        resolveConflictWithRemote,
        resolveConflictWithLocal,
        requireOwner,
    }
}
