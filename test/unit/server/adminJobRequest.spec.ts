import {
    createApp,
    createError,
    eventHandler,
    getQuery,
    toWebHandler,
    type H3Event,
} from 'nitro/h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { requireAdminJobRequest } from '../../../layers/admin/server/utils/session'
import { assertSessionNotBanned } from '../../../server/utils/eventHandler'

const requireUserSession = vi.fn()
const runTask = vi.fn(async () => ({ result: { ok: true } }))
let trustedOrigins: string[]
let siteUrl: string

beforeEach(() => {
    trustedOrigins = ['http://localhost:3000']
    siteUrl = 'http://localhost:3000'
    requireUserSession
        .mockReset()
        .mockResolvedValue({ user: { id: 'admin', role: 'admin', banned: false } })
    runTask.mockClear()
    for (const [k, v] of Object.entries({
        assertSessionNotBanned,
        createError,
        getQuery,
        requireUserSession,
        requireAdminJobRequest,
        runTask,
        getRuntimeStageConfig: () => ({ trustedOrigins }),
        useRuntimeConfig: () => ({ public: { siteUrl } }),
        promiseEventHandler: (h: unknown) => h,
    }))
        vi.stubGlobal(k, v)
})
afterEach(() => vi.unstubAllGlobals())

const runGuard = (
    method = 'POST',
    origin: string | null = siteUrl,
    headers: Record<string, string> = {},
) =>
    toWebHandler(
        createApp().use(
            eventHandler(async (event) => (await requireAdminJobRequest(event), { ok: true })),
        ),
    )(
        new Request('http://localhost:3000/api/admin/job/test', {
            method,
            headers: { ...(origin === null ? {} : { origin }), ...headers },
        }),
    )

const requestRoute = async (
    job: 'cleanup' | 'report',
    method = 'POST',
    origin: string | null = siteUrl,
) => {
    const mod =
        job === 'cleanup'
            ? await import('../../../layers/admin/server/api/admin/job/cleanup')
            : await import('../../../layers/admin/server/api/admin/job/report')
    const handler = mod.default as unknown as (ctx: { event: H3Event }) => Promise<unknown>
    return toWebHandler(createApp().use(eventHandler((event) => handler({ event }))))(
        new Request(`http://localhost:3000/api/admin/job/${job}?dryRun=1`, {
            method,
            headers: origin === null ? {} : { origin },
        }),
    )
}

describe('requireAdminJobRequest', () => {
    it('rejects non-POST methods, untrusted/malformed/non-HTTP origins, and preserves session errors', async () => {
        for (const method of ['GET', 'PUT']) expect((await runGuard(method)).status).toBe(405)
        const spoof = {
            host: 'evil.test',
            'x-forwarded-host': 'evil.test',
            'x-forwarded-proto': 'https',
        }
        for (const origin of [
            null,
            '',
            'null',
            'https://evil.test',
            'http://localhost:3000.evil.test',
            'http://localhost:3000/path',
            'http://localhost:3000/',
            'http://user@localhost:3000',
            'http://localhost:3000#fragment',
            'http://localhost:3000 https://evil.test',
            'http://localhost:3000, https://evil.test',
            'file://localhost:3000',
        ])
            expect((await runGuard('POST', origin, spoof)).status).toBe(403)

        trustedOrigins = [
            'ftp://localhost:3000',
            'file://localhost:3000',
            'http://localhost:3000/path',
        ]
        for (const origin of trustedOrigins)
            expect((await runGuard('POST', origin)).status).toBe(403)

        trustedOrigins = ['http://localhost:3000']
        for (const statusCode of [401, 403]) {
            requireUserSession.mockRejectedValueOnce(createError({ statusCode }))
            expect((await runGuard()).status).toBe(statusCode)
        }
    })

    it('accepts approved production/development origins and fails closed when empty', async () => {
        siteUrl = 'https://avatio.me'
        trustedOrigins = ['https://avatio.me']
        expect((await runGuard('POST', 'https://avatio.me')).status).toBe(200)

        const dev = 'https://dev.avatio.me'
        trustedOrigins = [dev]
        expect((await runGuard('POST', dev)).status).toBe(200)
        for (const bad of [siteUrl, 'https://other.example.workers.dev', 'https://avatio.me'])
            expect((await runGuard('POST', bad)).status).toBe(403)
        trustedOrigins = []
        expect((await runGuard('POST', dev)).status).toBe(403)
    })
})

describe.each(['cleanup', 'report'] as const)('%s HTTP job route', (job) => {
    it('dispatches approved POST once with dry-run query and blocks unauthorized requests', async () => {
        expect((await requestRoute(job)).status).toBe(200)
        expect(requireUserSession).toHaveBeenCalledTimes(1)
        expect(runTask.mock.calls).toEqual(
            job === 'cleanup'
                ? [['job:cleanup', { payload: { dryRun: true, actorUserId: 'admin' } }]]
                : [['job:report', { payload: { actorUserId: 'admin' } }]],
        )
        runTask.mockClear()
        expect((await requestRoute(job, 'GET')).status).toBe(405)
        expect((await requestRoute(job, 'POST', 'https://evil.test')).status).toBe(403)
        requireUserSession.mockRejectedValueOnce(createError({ statusCode: 401 }))
        expect((await requestRoute(job)).status).toBe(401)
        expect(runTask).not.toHaveBeenCalled()
    })
})
