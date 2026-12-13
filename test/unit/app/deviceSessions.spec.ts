import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { computed, readonly, ref } from 'vue'

import { type DeviceSession, useDeviceSessions } from '../../../app/composables/deviceSessions'

const currentUser = ref<{ id: string } | null>({ id: 'user-a' })
const switching = ref(false)
const [setActive, reload, requestFetch] = [vi.fn(), vi.fn(), vi.fn()]
let asyncFetcher: (() => Promise<DeviceSession[]>) | undefined
const target = { session: { token: 'target-token' }, user: { id: 'user-b' } } as DeviceSession

describe('device session account switching', () => {
    beforeEach(() => {
        currentUser.value = { id: 'user-a' }
        switching.value = false
        asyncFetcher = undefined
        setActive.mockReset()
        reload.mockReset()
        requestFetch.mockReset()
        for (const [k, v] of Object.entries({
            computed,
            readonly,
            useState: () => switching,
            useUserSession: () => ({ user: currentUser }),
            useRequestFetch: () => requestFetch,
            useAuthClient: () => ({ multiSession: { setActive }, revokeOtherSessions: vi.fn() }),
            useAsyncData: (_key: unknown, fetcher: () => Promise<DeviceSession[]>) => {
                asyncFetcher = fetcher
                return {
                    data: ref([target]),
                    error: ref(null),
                    status: ref('success'),
                    pending: ref(false),
                    clear: vi.fn(),
                    execute: vi.fn(),
                    refresh: vi.fn(),
                }
            },
            reloadNuxtApp: reload,
        }))
            vi.stubGlobal(k, v)
    })
    afterEach(() => vi.unstubAllGlobals())

    it('reloads only after Better Auth accepts the target session and stays active on error', async () => {
        setActive.mockResolvedValueOnce({ data: {}, error: null })
        const sessions = useDeviceSessions()
        await sessions.switchAccount(target)
        expect(setActive).toHaveBeenCalledWith({ sessionToken: 'target-token' })
        expect(reload).toHaveBeenCalledWith({ force: true })
        expect(sessions.switching.value).toBe(true)

        switching.value = false
        reload.mockReset()
        setActive.mockResolvedValueOnce({ data: null, error: { message: 'Invalid session token' } })
        await expect(sessions.switchAccount(target)).rejects.toThrow('Invalid session token')
        expect(reload).not.toHaveBeenCalled()
        expect(sessions.switching.value).toBe(false)
    })

    it('uses request-scoped fetch and handles null or rejected session payloads safely', async () => {
        useDeviceSessions()
        requestFetch.mockResolvedValueOnce(null)
        await expect(asyncFetcher?.()).resolves.toEqual([])
        expect(requestFetch).toHaveBeenCalledWith('/api/users/me/sessions')

        requestFetch.mockRejectedValueOnce(new Error('Unauthorized'))
        await expect(asyncFetcher?.()).resolves.toEqual([])

        currentUser.value = null
        await expect(asyncFetcher?.()).resolves.toEqual([])
    })
})
