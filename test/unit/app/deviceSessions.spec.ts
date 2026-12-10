import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { readonly, ref } from 'vue'

import { type DeviceSession, useDeviceSessions } from '../../../app/composables/deviceSessions'

const currentUser = ref<{ id: string } | null>({ id: 'user-a' })
const switching = ref(false)
const [setActive, reload] = [vi.fn(), vi.fn()]
const target = { session: { token: 'target-token' }, user: { id: 'user-b' } } as DeviceSession

describe('device session account switching', () => {
    beforeEach(() => {
        currentUser.value = { id: 'user-a' }
        switching.value = false
        setActive.mockReset()
        reload.mockReset()
        for (const [k, v] of Object.entries({
            readonly,
            useState: () => switching,
            useUserSession: () => ({ user: currentUser }),
            useAuthClient: () => ({ multiSession: { setActive }, revokeOtherSessions: vi.fn() }),
            useAsyncData: () => ({
                data: ref([target]),
                error: ref(null),
                status: ref('success'),
                pending: ref(false),
                clear: vi.fn(),
                execute: vi.fn(),
                refresh: vi.fn(),
            }),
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
})
