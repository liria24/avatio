import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { accounts, users } from '../../../database/schema'
import {
    LIRIA_ADMIN_LEASE_TTL_SECONDS,
    LIRIA_BOTS_BASE_URL,
    LIRIA_DISCORD_ADMINS_SYNC_KEY,
    normalizeNotificationPayload,
    sendLiriaNotification,
    syncDiscordAdmins,
    truncateRunes,
} from '../../../server/utils/discord'
import { createTestDb } from '../../helpers/d1'

type RuntimeGlobal = typeof globalThis & {
    __env__?: {
        STAGE?: string
        LIRIA_OIDC?: { getToken: () => Promise<string> }
    }
}

const runtimeGlobal = globalThis as RuntimeGlobal
const fetchMock = vi.fn()
const getTokenMock = vi.fn()

describe('Liria Discord OIDC client & admin lease sync', () => {
    beforeEach(() => {
        getTokenMock.mockReset().mockResolvedValue('oidc-jwt-token')
        fetchMock.mockReset().mockResolvedValue(
            new Response(
                JSON.stringify({ status: 'accepted', job_id: 'job-1', service_id: 'avatio' }),
                {
                    status: 202,
                },
            ),
        )
        vi.stubGlobal('fetch', fetchMock)
        vi.stubGlobal('logger', () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }))
        runtimeGlobal.__env__ = {
            STAGE: 'production',
            LIRIA_OIDC: { getToken: getTokenMock },
        }
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        delete runtimeGlobal.__env__
    })

    it('truncates by Unicode runes and enforces 64 KiB payload limits', () => {
        expect(truncateRunes('😀😁😂😃😄', 3)).toBe('😀😁…')
        expect(() =>
            normalizeNotificationPayload({ topic: 'INVALID TOPIC!', title: 'hello' }),
        ).toThrow('Invalid notification topic')

        const normalized = normalizeNotificationPayload({
            topic: 'report',
            title: 'あ'.repeat(300),
            body: '🐱'.repeat(4500),
            url: 'javascript:alert(1)',
            fields: Array.from({ length: 30 }, (_, index) => ({
                name: `Field ${index}`,
                value: 'v'.repeat(1100),
                inline: true,
            })),
        })
        expect(Array.from(normalized.title)).toHaveLength(256)
        expect(Array.from(normalized.body ?? '')).toHaveLength(4_000)
        expect(normalized.url).toBeUndefined()
        expect(normalized.fields).toHaveLength(25)
        expect(normalized.severity).toBe('info')
        expect(new TextEncoder().encode(JSON.stringify(normalized)).byteLength).toBeLessThanOrEqual(
            64 * 1024,
        )

        const oversized = normalizeNotificationPayload({
            topic: 'report',
            title: 'Size cap check',
            body: 'あ'.repeat(4_000),
            fields: Array.from({ length: 25 }, (_, index) => ({
                name: `Field ${index}`,
                value: 'あ'.repeat(1_024),
                inline: false,
            })),
        })
        expect(new TextEncoder().encode(JSON.stringify(oversized)).byteLength).toBeLessThanOrEqual(
            64 * 1024,
        )
    })

    it('sends notifications with OIDC bearer auth and skips when disabled or unbound', async () => {
        expect(
            await sendLiriaNotification({
                topic: 'feedback',
                severity: 'info',
                title: 'New report',
                body: 'Hello',
            }),
        ).toBe(true)
        expect(getTokenMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(`${LIRIA_BOTS_BASE_URL}/v1/notify`, {
            method: 'POST',
            headers: {
                Authorization: 'Bearer oidc-jwt-token',
                'content-type': 'application/json',
            },
            body: expect.any(String),
            signal: expect.any(AbortSignal),
            redirect: 'error',
        })

        fetchMock.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
        await expect(
            sendLiriaNotification({ topic: 'report', title: 'Should fail' }),
        ).rejects.toThrow('status 401')

        fetchMock.mockClear()
        runtimeGlobal.__env__ = { STAGE: 'development', LIRIA_OIDC: { getToken: getTokenMock } }
        expect(await sendLiriaNotification({ topic: 'report', title: 'Skip dev' })).toBe(false)
        runtimeGlobal.__env__ = { STAGE: 'production' }
        expect(await sendLiriaNotification({ topic: 'report', title: 'Skip no OIDC' })).toBe(false)
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('allocates monotonic revisions in D1 and syncs only active Discord-linked admins', async () => {
        const { sqlite, db } = createTestDb()
        try {
            const now = new Date()
            await db.insert(users).values([
                {
                    id: 'admin-active',
                    name: 'Taro',
                    username: 'taro',
                    displayUsername: 'Taro',
                    email: 'taro@example.test',
                    role: 'admin',
                    banned: false,
                },
                {
                    id: 'admin-banned',
                    name: 'Banned Admin',
                    username: 'banned_admin',
                    displayUsername: 'Banned Admin',
                    email: 'banned@example.test',
                    role: 'admin',
                    banned: true,
                },
                {
                    id: 'normal-user',
                    name: 'Normal User',
                    username: 'normal_user',
                    displayUsername: 'Normal User',
                    email: 'user@example.test',
                    role: 'user',
                    banned: false,
                },
                {
                    id: 'admin-no-discord',
                    name: 'Twitter Only',
                    username: 'twitter_only',
                    displayUsername: 'Twitter Only',
                    email: 'tw@example.test',
                    role: 'admin',
                    banned: false,
                },
            ])
            await db.insert(accounts).values([
                {
                    id: 'acc-admin-discord',
                    userId: 'admin-active',
                    providerId: 'discord',
                    providerAccountId: '123456789012345678',
                    createdAt: now,
                    updatedAt: now,
                },
                {
                    id: 'acc-banned-discord',
                    userId: 'admin-banned',
                    providerId: 'discord',
                    providerAccountId: '223456789012345678',
                    createdAt: now,
                    updatedAt: now,
                },
                {
                    id: 'acc-user-discord',
                    userId: 'normal-user',
                    providerId: 'discord',
                    providerAccountId: '323456789012345678',
                    createdAt: now,
                    updatedAt: now,
                },
                {
                    id: 'acc-admin-twitter',
                    userId: 'admin-no-discord',
                    providerId: 'twitter',
                    providerAccountId: '999999',
                    createdAt: now,
                    updatedAt: now,
                },
            ])

            fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
                const payload = JSON.parse(typeof init?.body === 'string' ? init.body : '') as {
                    revision: number
                    admins: unknown[]
                }
                return new Response(
                    JSON.stringify({
                        status: 'applied',
                        applied: true,
                        service_id: 'avatio',
                        current_revision: payload.revision,
                        active_count: payload.admins.length,
                    }),
                    { status: 200 },
                )
            })

            const first = await syncDiscordAdmins({ db })
            expect(first).toEqual({
                synced: true,
                revision: 1,
                activeCount: 1,
                response: {
                    status: 'applied',
                    applied: true,
                    service_id: 'avatio',
                    current_revision: 1,
                    active_count: 1,
                },
            })
            expect(fetchMock).toHaveBeenCalledWith(`${LIRIA_BOTS_BASE_URL}/v1/service/admins`, {
                method: 'PUT',
                headers: {
                    Authorization: 'Bearer oidc-jwt-token',
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    revision: 1,
                    lease_ttl_seconds: LIRIA_ADMIN_LEASE_TTL_SECONDS,
                    admins: [{ discord_user_id: '123456789012345678', display_name: 'Taro' }],
                }),
                signal: expect.any(AbortSignal),
                redirect: 'error',
            })

            // Demoting the active admin shrinks the synced list and increments revision.
            await db.update(users).set({ role: 'user' })
            const second = await syncDiscordAdmins({ db })
            expect(second).toMatchObject({ synced: true, revision: 2, activeCount: 0 })

            const savedState = await db.query.integrationSyncStates.findFirst({
                where: { key: { eq: LIRIA_DISCORD_ADMINS_SYNC_KEY } },
            })
            expect(savedState?.revision).toBe(2)

            // Disabled in development or without LIRIA_OIDC makes no network calls and preserves revision.
            fetchMock.mockClear()
            runtimeGlobal.__env__ = { STAGE: 'development', LIRIA_OIDC: { getToken: getTokenMock } }
            expect(await syncDiscordAdmins({ db })).toEqual({ synced: false, reason: 'disabled' })
            runtimeGlobal.__env__ = { STAGE: 'production' }
            expect(await syncDiscordAdmins({ db })).toEqual({
                synced: false,
                reason: 'missing_oidc_binding',
            })
            expect(fetchMock).not.toHaveBeenCalled()
            expect(
                (
                    await db.query.integrationSyncStates.findFirst({
                        where: { key: { eq: LIRIA_DISCORD_ADMINS_SYNC_KEY } },
                    })
                )?.revision,
            ).toBe(2)
        } finally {
            sqlite.close()
        }
    })
})
