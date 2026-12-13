import { createError } from 'nitro/h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { getFingerprint } from '../../../server/utils/fingerprint'

const headers = new Map<string, string>()

describe('getFingerprint', () => {
    beforeEach(() => {
        headers.clear()
        headers.set('cf-connecting-ip', '127.0.0.1')
        headers.set('user-agent', 'Mozilla/5.0')
        vi.stubGlobal('useEvent', () => ({}))
        vi.stubGlobal('getHeader', (_event: unknown, name: string) =>
            headers.get(name.toLowerCase()),
        )
        vi.stubGlobal('getRequestIP', () => '10.9.9.9')
        vi.stubGlobal('logger', () => ({ error: vi.fn() }))
        vi.stubGlobal('createError', createError)
        vi.stubGlobal('__env__', {
            NUXT_BETTER_AUTH_SECRET: 'test-fingerprint-hmac-secret-32chars',
        })
    })
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('hashes cf-connecting-ip with HMAC-SHA256, ignores User-Agent, and fails closed without secret', async () => {
        const first = await getFingerprint()
        expect(first).toMatch(/^[0-9a-f]{32}$/)
        expect(await getFingerprint()).toBe(first)

        headers.set('user-agent', 'DifferentBrowser/99.0')
        expect(await getFingerprint()).toBe(first)

        headers.set('cf-connecting-ip', '192.168.1.1')
        const ip1 = await getFingerprint()
        headers.set('cf-connecting-ip', '10.0.0.1')
        expect(ip1).not.toBe(await getFingerprint())

        headers.delete('cf-connecting-ip')
        const missingIp = await getFingerprint()
        expect(missingIp).toMatch(/^[0-9a-f]{32}$/)
        expect(missingIp).not.toBe(first)

        vi.stubGlobal('__env__', {})
        await expect(getFingerprint()).rejects.toMatchObject({ status: 500 })
    })
})
