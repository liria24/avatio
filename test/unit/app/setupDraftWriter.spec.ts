import { createDefaultSetupComposeForm, type SetupDraftContent } from '@avatio/core/setups'
import { describe, expect, it, vi } from 'vite-plus/test'

import { SetupDraftWriter, type SetupDraftTransport } from '../../../app/utils/setupDraftWriter'

const content = (name: string): SetupDraftContent => ({ ...createDefaultSetupComposeForm(), name })
const mkWriter = (
    overrides: Partial<SetupDraftTransport>,
    retryDelay?: () => number,
    initial?: ConstructorParameters<typeof SetupDraftWriter>[3],
) =>
    new SetupDraftWriter(
        {
            put: async () => ({ revision: 1 }),
            delete: async () => undefined,
            isConflict: () => false,
            isOffline: () => false,
            ...overrides,
        },
        () => undefined,
        retryDelay,
        initial,
    )

describe('SetupDraftWriter', () => {
    it('serializes saves and coalesces pending snapshots to the latest value', async () => {
        const calls: Parameters<SetupDraftTransport['put']>[0][] = []
        const saves: PromiseWithResolvers<{ revision: number } | null>[] = []
        const writer = mkWriter({
            put(input) {
                calls.push(input)
                const save = Promise.withResolvers<{ revision: number } | null>()
                saves.push(save)
                return save.promise
            },
            delete: vi.fn(),
        })
        writer.queue(content('first'), null)
        writer.queue(content('discarded middle'), null)
        writer.queue(content('latest'), 'setup-1')
        const flushed = writer.flush()
        expect(calls).toHaveLength(1)
        saves[0]!.resolve({ revision: 1 })
        await vi.waitFor(() => expect(calls).toHaveLength(2))
        expect(calls[1]).toMatchObject({
            expectedRevision: 1,
            setupId: 'setup-1',
            content: { name: 'latest' },
        })
        saves[1]!.resolve({ revision: 2 })
        await flushed
        expect(writer.snapshot).toMatchObject({ revision: 2, status: 'saved' })
    })

    it('waits for an in-flight save before deleting, so a discarded draft cannot reappear', async () => {
        const save = Promise.withResolvers<{ revision: number } | null>()
        const remove = vi.fn(async () => undefined)
        const writer = mkWriter({ put: () => save.promise, delete: remove }, undefined, {
            id: 'draft-1',
            revision: 0,
            status: 'new',
        })
        writer.queue(content('saving'), null)
        const discarded = writer.discard()
        expect(remove).not.toHaveBeenCalled()
        save.resolve({ revision: 1 })
        await discarded
        expect(remove).toHaveBeenCalledWith('draft-1')
        expect(writer.snapshot).toMatchObject({ revision: 0, status: 'new' })
        expect(writer.snapshot.id).not.toBe('draft-1')
    })

    it('ignores an old save result after switching draft sessions', async () => {
        const save = Promise.withResolvers<{ revision: number } | null>()
        const writer = mkWriter({ put: () => save.promise }, undefined, {
            id: 'draft-a',
            revision: 1,
            status: 'saved',
        })
        writer.queue(content('old draft'), null)
        const switched = writer.switchSession('draft-b', 7)
        save.resolve({ revision: 2 })
        await switched
        expect(writer.snapshot).toEqual({ id: 'draft-b', revision: 7, status: 'restored' })
    })

    it('stops automatic writes on conflict and backs off while offline before retrying', async () => {
        const conflict = Object.assign(new Error('conflict'), { statusCode: 409 })
        const conflicting = mkWriter({
            put: async () => Promise.reject(conflict),
            isConflict: (e) => e === conflict,
        })
        conflicting.queue(content('conflicting'), null)
        await conflicting.flush()
        expect(conflicting.snapshot).toMatchObject({ revision: 0, status: 'conflict' })

        vi.useFakeTimers()
        let attempts = 0
        const offline = mkWriter(
            {
                put: async () =>
                    ++attempts === 1 ? Promise.reject(new Error('offline')) : { revision: 1 },
                isOffline: () => attempts === 1,
            },
            () => 10,
        )
        offline.queue(content('offline'), null)
        await offline.flush()
        expect(offline.snapshot.status).toBe('offline')
        await vi.advanceTimersByTimeAsync(10)
        await offline.flush()
        expect(offline.snapshot).toMatchObject({ revision: 1, status: 'saved' })
        vi.useRealTimers()
    })

    it('stops immediately on non-retryable 4xx errors and caps retries for transient failures', async () => {
        const badRequestPut = vi.fn(async () =>
            Promise.reject(Object.assign(new Error('bad request'), { statusCode: 400 })),
        )
        const nonRetryable = mkWriter({
            put: badRequestPut,
            isRetryable: (err) => {
                const status = (err as { statusCode?: number }).statusCode
                return !status || status >= 500
            },
        })
        nonRetryable.queue(content('invalid'), null)
        await nonRetryable.flush()
        expect(badRequestPut).toHaveBeenCalledTimes(1)
        expect(nonRetryable.snapshot.status).toBe('error')

        vi.useFakeTimers()
        const serverErrorPut = vi.fn(async () =>
            Promise.reject(Object.assign(new Error('unavailable'), { statusCode: 503 })),
        )
        const capped = mkWriter(
            {
                put: serverErrorPut,
                isRetryable: () => true,
            },
            () => 10,
        )
        capped.queue(content('transient'), null)
        await vi.waitFor(() => expect(serverErrorPut).toHaveBeenCalledTimes(1))
        for (let i = 0; i < 6; i++) {
            await vi.advanceTimersByTimeAsync(10)
            await Promise.resolve()
        }
        // 1 initial attempt + 5 retries = 6 total attempts max
        expect(serverErrorPut).toHaveBeenCalledTimes(6)
        expect(capped.snapshot.status).toBe('error')
        vi.useRealTimers()
    })
})
