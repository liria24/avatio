import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const limit = vi.fn()
const run = async (
    binding: 'RATE_LIMIT_USER_ACTION' | 'RATE_LIMIT_IMAGE' | 'RATE_LIMIT_DRAFT',
    key: string,
) => (await import('../../../server/utils/rateLimit')).enforceRateLimit({ binding, key })

beforeEach(() => {
    limit.mockReset()
    vi.stubGlobal('logger', () => ({ error: vi.fn() }))
    vi.stubGlobal('createError', (input: unknown) => input)
})
afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
})

describe('enforceRateLimit', () => {
    it('fails closed outside dev when bindings are missing, resolves from event/env, and throws 429 on reject', async () => {
        vi.stubGlobal('__env__', { STAGE: 'production' })
        await expect(run('RATE_LIMIT_USER_ACTION', 'user:test')).rejects.toMatchObject({
            status: 500,
        })
        vi.stubGlobal('__env__', { STAGE: 'development' })
        await expect(run('RATE_LIMIT_DRAFT', 'drafts:user-id')).rejects.toMatchObject({
            status: 500,
        })
        vi.stubGlobal('__env__', {})
        await expect(run('RATE_LIMIT_DRAFT', 'drafts:user-id')).rejects.toMatchObject({
            status: 500,
        })
        expect(limit).not.toHaveBeenCalled()

        vi.stubGlobal('__env__', { RATE_LIMIT_USER_ACTION: { limit } })
        limit.mockResolvedValueOnce({ success: true })
        await run('RATE_LIMIT_USER_ACTION', 'feedback:fingerprint')
        expect(limit).toHaveBeenCalledWith({ key: 'feedback:fingerprint' })

        vi.stubGlobal('__env__', {})
        vi.stubGlobal('useEvent', () => ({
            req: { runtime: { cloudflare: { env: { RATE_LIMIT_DRAFT: { limit } } } } },
        }))
        limit.mockResolvedValueOnce({ success: true })
        await run('RATE_LIMIT_DRAFT', 'drafts:event-user')
        expect(limit).toHaveBeenLastCalledWith({ key: 'drafts:event-user' })

        vi.stubGlobal('useEvent', () => {
            throw new Error('no event')
        })
        vi.stubGlobal('__env__', { RATE_LIMIT_IMAGE: { limit } })
        limit.mockResolvedValueOnce({ success: false })
        await expect(run('RATE_LIMIT_IMAGE', 'images:user-id')).rejects.toMatchObject({
            status: 429,
            message: 'Too many requests. Please try again later.',
        })
    })
})
