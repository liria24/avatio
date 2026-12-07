import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { getFingerprint } from '../../../server/utils/fingerprint'

const [mockGetHeaders, mockGetRequestIP] = [vi.fn(), vi.fn()]
vi.stubGlobal('useEvent', vi.fn().mockReturnValue({}))
vi.stubGlobal('getHeaders', mockGetHeaders)
vi.stubGlobal('getRequestIP', mockGetRequestIP)

describe('getFingerprint', () => {
    beforeEach(() => {
        mockGetHeaders.mockReturnValue({ 'user-agent': 'Mozilla/5.0' })
        mockGetRequestIP.mockReturnValue('127.0.0.1')
    })

    it('hashes IP and user-agent deterministically, differentiates changes, and defaults missing UA to unknown', async () => {
        expect(await getFingerprint()).toBe(await getFingerprint())
        mockGetRequestIP.mockReturnValueOnce('192.168.1.1')
        const ip1 = await getFingerprint()
        mockGetRequestIP.mockReturnValueOnce('10.0.0.1')
        expect(ip1).not.toBe(await getFingerprint())

        mockGetHeaders.mockReturnValueOnce({ 'user-agent': 'Chrome/120' })
        const ua1 = await getFingerprint()
        mockGetHeaders.mockReturnValueOnce({ 'user-agent': 'Firefox/121' })
        expect(ua1).not.toBe(await getFingerprint())

        mockGetHeaders.mockReturnValue({})
        const absent = await getFingerprint()
        mockGetHeaders.mockReturnValue({ 'user-agent': 'unknown' })
        expect(absent).toBe(await getFingerprint())
    })
})
