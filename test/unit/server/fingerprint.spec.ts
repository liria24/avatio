import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { getFingerprintFromHeaders } from '../../../server/utils/fingerprint'

const SECRET = 'test-fingerprint-hmac-secret-32chars'

describe('getFingerprintFromHeaders', () => {
    beforeEach(() => {
        vi.stubGlobal('__env__', { NUXT_BETTER_AUTH_SECRET: SECRET })
    })
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('hashes cf-connecting-ip with HMAC-SHA256, ignores User-Agent, and fails closed without secret', async () => {
        const makeHeaders = (overrides: Record<string, string | null> = {}) => {
            const headers = new Headers({
                'cf-connecting-ip': '127.0.0.1',
                'user-agent': 'Mozilla/5.0',
            })
            for (const [k, v] of Object.entries(overrides)) {
                if (v === null) headers.delete(k)
                else headers.set(k, v)
            }
            return headers
        }

        const first = await getFingerprintFromHeaders(makeHeaders())
        expect(first).toMatch(/^[0-9a-f]{32}$/)
        expect(await getFingerprintFromHeaders(makeHeaders())).toBe(first)
        expect(
            await getFingerprintFromHeaders(makeHeaders({ 'user-agent': 'DifferentBrowser/99.0' })),
        ).toBe(first)

        const ip1 = await getFingerprintFromHeaders(
            makeHeaders({ 'cf-connecting-ip': '192.168.1.1' }),
        )
        expect(ip1).not.toBe(
            await getFingerprintFromHeaders(makeHeaders({ 'cf-connecting-ip': '10.0.0.1' })),
        )

        const missingIp = await getFingerprintFromHeaders(makeHeaders({ 'cf-connecting-ip': null }))
        expect(missingIp).toMatch(/^[0-9a-f]{32}$/)
        expect(missingIp).not.toBe(first)

        expect(await getFingerprintFromHeaders(makeHeaders(), { fallbackSecret: SECRET })).toBe(
            first,
        )

        vi.stubGlobal('__env__', {})
        await expect(getFingerprintFromHeaders(makeHeaders())).rejects.toMatchObject({
            statusCode: 500,
        })
    })
})
