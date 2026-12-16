import { createError } from 'nitro/h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
    claimIdempotencyRequest,
    completeIdempotencyRequest,
    releaseIdempotencyRequest,
} from '../../../server/utils/idempotency'
import { createTestDb, qCount } from '../../helpers/d1'

let ctx: ReturnType<typeof createTestDb>
const key = '4ecb4ccc-216c-4a66-b538-0a83f55fb9cc'
const makeEvent = (idempotencyKey?: string) => {
    const setHeader = vi.fn()
    return {
        event: {
            node: { req: { headers: { 'idempotency-key': idempotencyKey } }, res: { setHeader } },
        },
        setHeader,
    }
}

describe('idempotency request claims', () => {
    beforeEach(() => {
        ctx = createTestDb()
        vi.stubGlobal('createError', createError)
        vi.stubGlobal(
            'getHeader',
            (e: ReturnType<typeof makeEvent>['event']) => e.node.req.headers['idempotency-key'],
        )
        vi.stubGlobal(
            'setResponseHeader',
            (e: ReturnType<typeof makeEvent>['event'], n: string, v: string | number) =>
                e.node.res.setHeader(n, v),
        )
    })
    afterEach(() => {
        ctx.sqlite.close()
        vi.unstubAllGlobals()
    })

    it('separates scopes/routes, requires UUID key, and reclaims expired pending claims', async () => {
        await expect(
            claimIdempotencyRequest({
                event: makeEvent().event as never,
                db: ctx.db,
                scope: 'user:1',
                route: '/api/feedbacks',
                body: {},
            }),
        ).rejects.toMatchObject({ statusCode: 400 })
        const opts = {
            db: ctx.db,
            event: makeEvent(key).event as never,
            scope: 'user:1',
            route: '/api/feedbacks',
            body: {},
        }
        const [first, otherUser, otherRoute] = [
            await claimIdempotencyRequest(opts),
            await claimIdempotencyRequest({ ...opts, scope: 'user:2' }),
            await claimIdempotencyRequest({ ...opts, route: '/api/reports/user' }),
        ]
        expect(new Set([first.id, otherUser.id, otherRoute.id]).size).toBe(3)
        ctx.sqlite
            .prepare('UPDATE idempotency_requests SET lease_expires_at = 0 WHERE id = ?')
            .run(first.id)
        expect(await claimIdempotencyRequest(opts)).toMatchObject({ id: first.id, replay: false })
        await expect(claimIdempotencyRequest(opts)).rejects.toMatchObject({ statusCode: 409 })
        await expect(claimIdempotencyRequest({ ...opts, scope: 'user:2' })).rejects.toMatchObject({
            statusCode: 409,
        })
        expect(qCount(ctx.sqlite, 'idempotency_requests')).toBe(3)
    })

    it('allows one parallel claim with Retry-After, replays canonical bodies, and rejects changed bodies', async () => {
        const [e1, e2] = [makeEvent(key), makeEvent(key)]
        const opts = {
            db: ctx.db,
            scope: 'user:1',
            route: '/api/feedbacks',
            body: { comment: 'same' },
        }
        const results = await Promise.allSettled(
            [e1, e2].map(({ event }) =>
                claimIdempotencyRequest({ ...opts, event: event as never }),
            ),
        )
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
        expect(results.find((r) => r.status === 'rejected')).toMatchObject({
            reason: { statusCode: 409 },
        })
        expect(e1.setHeader.mock.calls.length + e2.setHeader.mock.calls.length).toBe(1)

        const base = {
            event: makeEvent(key).event as never,
            db: ctx.db,
            scope: 'user:1',
            route: '/api/reports/user',
        }
        const claim = await claimIdempotencyRequest({ ...base, body: { first: 1, second: 2 } })
        claim.resourceId = '42'
        await completeIdempotencyRequest(ctx.db, claim, { id: 42 })
        expect(
            await claimIdempotencyRequest({ ...base, body: { second: 2, first: 1 } }),
        ).toMatchObject({ id: claim.id, replay: true, response: { id: 42 }, statusCode: 200 })
        await expect(
            claimIdempotencyRequest({ ...base, body: { first: 99, second: 2 } }),
        ).rejects.toMatchObject({ statusCode: 409 })
    })

    it('reclaims lease at exact millisecond boundary (leaseExpiresAt === now), ignores expired rows, and releases pending claims', async () => {
        vi.useFakeTimers()
        try {
            const fixed = new Date('2026-06-01T00:00:00.000Z')
            vi.setSystemTime(fixed)
            const opts = {
                event: makeEvent(key).event as never,
                db: ctx.db,
                scope: 'user:boundary',
                route: '/api/feedbacks',
                body: { comment: 'boundary' },
            }
            const claim = await claimIdempotencyRequest(opts)
            ctx.sqlite
                .prepare('UPDATE idempotency_requests SET lease_expires_at = ? WHERE id = ?')
                .run(fixed.getTime(), claim.id)
            expect(await claimIdempotencyRequest(opts)).toMatchObject({
                id: claim.id,
                replay: false,
            })

            ctx.sqlite
                .prepare('UPDATE idempotency_requests SET expires_at = ? WHERE id = ?')
                .run(fixed.getTime() - 1, claim.id)
            const reissued = await claimIdempotencyRequest({
                ...opts,
                body: { comment: 'new-after-expiry' },
            })
            expect(reissued.id).not.toBe(claim.id)
            expect(reissued.replay).toBe(false)

            await releaseIdempotencyRequest(ctx.db, reissued)
            const afterRelease = await claimIdempotencyRequest({
                ...opts,
                body: { comment: 'after-release' },
            })
            expect(afterRelease.replay).toBe(false)
        } finally {
            vi.useRealTimers()
        }
    })
})
