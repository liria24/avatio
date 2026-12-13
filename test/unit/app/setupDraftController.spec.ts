import 'fake-indexeddb/auto'
import { createDefaultSetupComposeForm } from '@avatio/core/setups'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { reactive, readonly, ref, type Ref } from 'vue'

import { useSetupDraftController } from '../../../app/composables/setupDraftController'
import * as recovery from '../../../app/utils/setupDraftRecovery'
import { SetupDraftWriter } from '../../../app/utils/setupDraftWriter'

const [ownerId, id] = ['user-a', '00000000-0000-4000-8000-000000000001']
const user = ref<{ id: string } | null>({ id: ownerId })
const requestFetch = vi.fn()
const content = (name: string) => ({ ...createDefaultSetupComposeForm(), name })
const record = (name = 'private to A', revision = 0) => ({
    ownerId,
    id,
    revision,
    setupId: null,
    content: content(name),
    updatedAt: 1,
})
const httpErr = (msg: string, statusCode?: number) => Object.assign(new Error(msg), { statusCode })
const ctrl = (onDraftId: (id: string | null) => void = () => {}, pts?: Ref<boolean>) =>
    useSetupDraftController(onDraftId, pts)

describe('setup draft controller owner and recovery boundary', () => {
    beforeEach(() => {
        user.value = { id: ownerId }
        requestFetch.mockReset()
        for (const [k, v] of Object.entries({
            reactive,
            readonly,
            useUserSession: () => ({ user }),
            useRequestFetch: () => requestFetch,
            SetupDraftWriter,
            ...recovery,
        }))
            vi.stubGlobal(k, v)
    })
    afterEach(async () => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
        await Promise.all([
            recovery.deleteSetupDraftRecovery(ownerId, id),
            recovery.deleteSetupDraftRecovery('user-b', id),
        ])
    })

    it('keeps draft ID identical on first-save failure and binds owner on late hydration', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        requestFetch.mockRejectedValueOnce(httpErr('conflict', 409))
        const onDraftId = vi.fn()
        const c1 = ctrl(onDraftId)
        const initialId = c1.state.id
        c1.schedule(content('unsaved'), null)
        await c1.flush()
        expect(c1.state.id).toBe(initialId)
        expect(onDraftId).toHaveBeenLastCalledWith(initialId)
        expect(requestFetch).toHaveBeenCalledWith(
            `/api/setup-drafts/${initialId}`,
            expect.objectContaining({ method: 'PUT' }),
        )
        await expect(c1.loadRecovery(initialId)).resolves.toMatchObject({
            ownerId,
            id: initialId,
            content: { name: 'unsaved' },
        })
        await recovery.deleteSetupDraftRecovery(ownerId, initialId)

        user.value = null
        requestFetch.mockResolvedValueOnce({ revision: 1 })
        const c2 = ctrl()
        user.value = { id: ownerId }
        c2.schedule(content('first hydrated edit'), null)
        await c2.flush()
        expect(requestFetch).toHaveBeenLastCalledWith(
            `/api/setup-drafts/${c2.state.id}`,
            expect.objectContaining({
                method: 'PUT',
                body: expect.objectContaining({
                    content: expect.objectContaining({ name: 'first hydrated edit' }),
                }),
            }),
        )
    })

    it.each([401, 403, 400])(
        'does not fall back after authoritative HTTP %s',
        async (statusCode) => {
            await recovery.saveSetupDraftRecovery(record())
            const denied = httpErr('denied', statusCode)
            requestFetch.mockRejectedValue(denied)
            await expect(ctrl().load(id)).rejects.toBe(denied)
        },
    )

    it.each([undefined, 503, 404])(
        'recovers same-owner unsaved first writes after %s',
        async (statusCode) => {
            await recovery.saveSetupDraftRecovery(record())
            requestFetch.mockRejectedValue(httpErr('unavailable', statusCode))
            await expect(ctrl().load(id)).resolves.toMatchObject({
                id,
                revision: 0,
                content: { name: 'private to A' },
                recoveredLocally: true,
            })
        },
    )

    it('enforces owner isolation, ignores deleted-remote 404, merges newer local edits, and aborts on mid-load owner change', async () => {
        await recovery.saveSetupDraftRecovery(record())
        user.value = { id: 'user-b' }
        const denied = httpErr('not found', 404)
        requestFetch.mockRejectedValueOnce(denied)
        await expect(ctrl().load(id)).rejects.toBe(denied)
        await expect(recovery.loadSetupDraftRecovery(ownerId, id)).resolves.toEqual(record())

        user.value = { id: ownerId }
        await recovery.saveSetupDraftRecovery(record('deleted remotely', 3))
        requestFetch.mockRejectedValueOnce(denied)
        await expect(ctrl().load(id)).rejects.toBe(denied)

        await recovery.saveSetupDraftRecovery(record('stale local edit', 3))
        const remoteNewer = {
            ...record('newer server content', 4),
            createdAt: new Date(0),
            updatedAt: new Date(2),
        }
        const conflictCtrl = ctrl()
        const callsBefore = requestFetch.mock.calls.length
        requestFetch.mockResolvedValueOnce(remoteNewer)
        await expect(conflictCtrl.load(id)).resolves.toMatchObject({
            revision: 3,
            content: { name: 'stale local edit' },
            conflict: true,
        })
        expect(conflictCtrl.conflictRemote.value).toEqual(remoteNewer)

        await conflictCtrl.switchSession(id, 3, 'conflict')
        conflictCtrl.schedule(content('further local edit'), null)
        await conflictCtrl.flush()
        expect(conflictCtrl.state.status).toBe('conflict')
        expect(requestFetch).toHaveBeenCalledTimes(callsBefore + 1)

        const resolvedRemote = await conflictCtrl.resolveConflictWithRemote()
        expect(resolvedRemote).toEqual(remoteNewer)
        expect(conflictCtrl.state).toMatchObject({ revision: 4, status: 'restored' })
        await expect(conflictCtrl.loadRecovery(id)).resolves.toBeNull()

        const overwriteCtrl = ctrl()
        await recovery.saveSetupDraftRecovery(record('stale local edit', 3))
        requestFetch.mockResolvedValueOnce(remoteNewer)
        await overwriteCtrl.load(id)
        await overwriteCtrl.switchSession(id, 3, 'conflict')
        requestFetch.mockResolvedValueOnce(remoteNewer).mockResolvedValueOnce({ revision: 5 })
        await overwriteCtrl.resolveConflictWithLocal(content('merged local edit'), null)
        expect(overwriteCtrl.state).toMatchObject({ revision: 5, status: 'saved' })

        // Corrupted local recovery record is removed and falls back to remote.
        await recovery.saveSetupDraftRecovery({
            ...record('corrupt', 3),
            content: { invalid: true } as never,
        })
        requestFetch.mockResolvedValueOnce(remoteNewer)
        await expect(ctrl().load(id)).resolves.toEqual(remoteNewer)
        await expect(recovery.loadSetupDraftRecovery(ownerId, id)).resolves.toBeNull()

        const gate = Promise.withResolvers<null>()
        requestFetch.mockImplementationOnce(() => gate.promise)
        const loaded = ctrl().load(id)
        user.value = { id: 'user-b' }
        gate.resolve(null)
        await expect(loaded).rejects.toThrow('Draft owner changed')
    })

    it('keeps debounced edits recoverable, tracks saving state, omits disabled points, and cleans up on discard', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const [first, second] = [
            Promise.withResolvers<{ revision: number }>(),
            Promise.withResolvers<{ revision: number }>(),
        ]
        requestFetch
            .mockImplementationOnce(() => first.promise)
            .mockImplementationOnce(() => second.promise)
        const c = ctrl()
        c.schedule(content('first'), null)
        await vi.advanceTimersByTimeAsync(2000)
        expect(c.state.status).toBe('saving')
        c.schedule(content('second'), null)
        first.resolve({ revision: 1 })
        await first.promise
        await vi.waitFor(() => expect(c.state).toMatchObject({ status: 'unsaved', revision: 1 }))
        await expect(c.loadRecovery(c.state.id)).resolves.toMatchObject({
            revision: 1,
            content: { name: 'second' },
        })
        await vi.advanceTimersByTimeAsync(2000)
        await vi.waitFor(() => expect(requestFetch).toHaveBeenCalledTimes(2))
        expect(c.state.status).toBe('saving')
        second.resolve({ revision: 2 })
        await second.promise
        await vi.waitFor(() => expect(c.state.status).toBe('saved'))
        expect(requestFetch).toHaveBeenLastCalledWith(
            `/api/setup-drafts/${c.state.id}`,
            expect.objectContaining({
                body: expect.objectContaining({
                    content: expect.objectContaining({ name: 'second' }),
                }),
            }),
        )
        await recovery.deleteSetupDraftRecovery(ownerId, c.state.id)

        requestFetch
            .mockReset()
            .mockResolvedValueOnce({ revision: 1 })
            .mockResolvedValueOnce({ success: true })
        const cNoPoints = ctrl(undefined, ref(false))
        cNoPoints.schedule(
            {
                ...content('Draft'),
                points: [{ id: 'p', entryId: 'e', imageId: 'i', x: 0.25, y: 0.5 }],
            },
            null,
        )
        await cNoPoints.flush()
        expect(requestFetch.mock.calls[0]?.[1].body.content).not.toHaveProperty('points')
        const draftId = cNoPoints.state.id
        await cNoPoints.discard()
        expect(requestFetch).toHaveBeenLastCalledWith(`/api/setup-drafts/${draftId}`, {
            method: 'DELETE',
            query: { expectedRevision: 1 },
        })
        await expect(cNoPoints.loadRecovery(draftId)).resolves.toBeNull()
    })
})
