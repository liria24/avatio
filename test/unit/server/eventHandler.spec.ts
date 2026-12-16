import { createError, type H3Event } from 'nitro/h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
    assertSessionNotBanned,
    authedSessionEventHandler,
    promiseEventHandler,
    sessionEventHandler,
    useEvent,
} from '../../../server/utils/eventHandler'
import { canUseSetupItemPoints } from '../../../server/utils/setups/itemPointsRollout'

describe('eventHandler, banned-user policy, and rollout helpers', () => {
    const db = { kind: 'db' }
    const event = { context: {}, path: '/api/admin/test' } as unknown as H3Event

    beforeEach(() => {
        vi.stubGlobal('createError', createError)
        vi.stubGlobal('useDB', () => db)
        vi.stubGlobal('isDatabaseUniqueConflict', (error: unknown) => error === 'unique')
        vi.stubGlobal(
            'assertLegalAgreement',
            vi.fn(async () => undefined),
        )
    })
    afterEach(() => {
        vi.unstubAllGlobals()
        vi.resetModules()
    })

    it('binds H3Event via AsyncLocalStorage and maps unique conflicts to 409', async () => {
        const ok = promiseEventHandler(({ db: passedDb }) => ({
            sameEvent: useEvent() === event,
            passedDb,
        }))
        await expect(ok(event)).resolves.toEqual({ sameEvent: true, passedDb: db })
        await expect(
            promiseEventHandler(() => {
                throw 'unique'
            })(event),
        ).rejects.toMatchObject({ statusCode: 409 })
    })

    it('maps Better Auth APIError instances to their numeric HTTP status code', async () => {
        const apiError = Object.assign(new Error('Invalid session'), {
            name: 'APIError',
            status: 'UNAUTHORIZED',
            statusCode: 401,
            body: { message: 'Session is invalid' },
        })
        await expect(
            promiseEventHandler(() => {
                throw apiError
            })(event),
        ).rejects.toMatchObject({ statusCode: 401, statusMessage: 'UNAUTHORIZED' })
    })

    it('enforces banned-user policy independently across assertSessionNotBanned, handlers, and requireAdminSession', async () => {
        const forbidden = new Error('forbidden')
        vi.stubGlobal('serverError', { forbidden: () => forbidden })
        expect(() =>
            assertSessionNotBanned({
                user: { id: 'admin-1', role: 'admin', banned: true },
            } as never),
        ).toThrow(forbidden)
        expect(() =>
            assertSessionNotBanned({
                user: { id: 'user-1', role: 'user', banned: false },
            } as never),
        ).not.toThrow()

        const activeAdmin = { user: { id: 'admin-1', role: 'admin', banned: false } }
        const bannedAdmin = { user: { id: 'admin-1', role: 'admin', banned: true } }
        const requireUserSession = vi
            .fn()
            .mockResolvedValueOnce(activeAdmin)
            .mockResolvedValueOnce(bannedAdmin)
        vi.stubGlobal('requireUserSession', requireUserSession)
        vi.stubGlobal('assertSessionNotBanned', assertSessionNotBanned)
        const { requireAdminSession } = await import('../../../layers/admin/server/utils/session')
        await expect(requireAdminSession(event)).resolves.toBe(activeAdmin)
        expect(requireUserSession).toHaveBeenCalledWith(event, { user: { role: 'admin' } })
        await expect(requireAdminSession(event)).rejects.toThrow(forbidden)

        const banned = { user: { id: 'u1', role: 'user', banned: true } }
        vi.stubGlobal('getRequestSession', async () => banned)
        vi.stubGlobal('requireUserSession', async () => banned)
        vi.stubGlobal('serverError', undefined)
        await expect(
            sessionEventHandler(() => 'ok', { rejectBannedUser: true })(event),
        ).rejects.toMatchObject({ statusCode: 403 })
        await expect(authedSessionEventHandler(() => 'ok')(event)).rejects.toMatchObject({
            statusCode: 403,
        })
        await expect(
            authedSessionEventHandler(() => 'ok', {
                rejectBannedUser: false,
                requireLegalAgreement: false,
            })(event),
        ).resolves.toBe('ok')

        const activeUser = { user: { id: 'u2', role: 'user', banned: false } }
        vi.stubGlobal('requireUserSession', async () => activeUser)
        const legalCheck = vi
            .fn()
            .mockRejectedValueOnce(createError({ statusCode: 403, message: 'Agreement required' }))
            .mockResolvedValue(undefined)
        vi.stubGlobal('assertLegalAgreement', legalCheck)
        await expect(authedSessionEventHandler(() => 'ok')(event)).rejects.toMatchObject({
            statusCode: 403,
        })
        expect(legalCheck).toHaveBeenCalledWith(event, db, 'u2')
        await expect(
            authedSessionEventHandler(() => 'ok', { requireLegalAgreement: false })(event),
        ).resolves.toBe('ok')
        expect(legalCheck).toHaveBeenCalledTimes(1)
    })

    it('evaluates setup item points rollout against runtime feature flags', async () => {
        for (const enabled of [true, false]) {
            vi.stubGlobal('getFeatureFlags', () => ({ isEnabled: async () => enabled }))
            await expect(canUseSetupItemPoints(event, { id: 'a', role: 'admin' })).resolves.toBe(
                enabled,
            )
        }
    })
})
