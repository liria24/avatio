import { betterAuth } from 'better-auth/minimal'
import { testUtils } from 'better-auth/plugins'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { accounts } from '../../../database/schema'
import { createAvatioAuthOptions } from '../../../server/auth.config'
import { createTestD1, createTestDb } from '../../helpers/d1'

vi.mock('@nuxtjs/better-auth/config', () => ({ defineServerAuth: (v: unknown) => v }))

const origin = 'https://avatio.me'
const fetchMock = vi.fn()
const getTokenMock = vi.fn()
const parseJsonBody = (init?: RequestInit): Record<string, unknown> =>
    JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>

const buildAuth = (binding: unknown, includeDiscordSecrets = true) => {
    vi.stubGlobal('__env__', {
        APP_DB: binding,
        STAGE: 'production',
        TWITTER_CLIENT_SECRET: 'synthetic-twitter-secret',
        LIRIA_OIDC: { getToken: getTokenMock },
        ...(includeDiscordSecrets
            ? {
                  DISCORD_CLIENT_ID: 'discord-client-id',
                  DISCORD_CLIENT_SECRET: 'discord-client-secret',
              }
            : {}),
    })
    const options = createAvatioAuthOptions({
        runtimeConfig: { public: { siteUrl: origin, emailPasswordAuthEnabled: false } },
    } as Parameters<typeof createAvatioAuthOptions>[0])
    const auth = betterAuth({
        ...options,
        baseURL: origin,
        secret: 'production-test-secret-with-more-than-32-characters',
        plugins: [...(options.plugins ?? []), testUtils()],
    })
    return { options, auth }
}

describe('admin-only Discord OAuth & sync hooks', () => {
    beforeEach(() => {
        getTokenMock.mockReset().mockResolvedValue('oidc-jwt-token')
        fetchMock.mockReset().mockImplementation(async (_url: string, init?: RequestInit) => {
            const payload = parseJsonBody(init) as {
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
        vi.stubGlobal('fetch', fetchMock)
        vi.stubGlobal('logger', () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }))
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('configures Discord OAuth only when secrets are present and blocks sign-in / non-admin linking', async () => {
        const { sqlite, binding } = createTestD1()
        try {
            const withoutDiscord = buildAuth(binding, false)
            expect(withoutDiscord.options.socialProviders).not.toHaveProperty('discord')

            const { options, auth } = buildAuth(binding, true)
            expect(options.socialProviders).toMatchObject({
                discord: {
                    clientId: 'discord-client-id',
                    clientSecret: 'discord-client-secret',
                    disableDefaultScope: true,
                    scope: ['identify'],
                    disableSignUp: true,
                    disableImplicitSignUp: true,
                },
            })

            const signInRes = await auth.handler(
                new Request(`${origin}/api/auth/sign-in/social`, {
                    method: 'POST',
                    headers: { origin, 'content-type': 'application/json' },
                    body: JSON.stringify({ provider: 'discord', disableRedirect: true }),
                }),
            )
            expect(signInRes.status).toBe(403)

            const unauthLinkRes = await auth.handler(
                new Request(`${origin}/api/auth/link-social`, {
                    method: 'POST',
                    headers: { origin, 'content-type': 'application/json' },
                    body: JSON.stringify({ provider: 'discord', disableRedirect: true }),
                }),
            )
            expect(unauthLinkRes.status).toBe(401)

            const helpers = (await auth.$context).test
            const createSignedInUser = async (id: string, role: 'user' | 'admin') => {
                await helpers.saveUser(
                    helpers.createUser({
                        id,
                        email: `${id}@example.test`,
                        name: id,
                        username: id.replaceAll('-', '_'),
                        displayUsername: id,
                        role,
                        banned: false,
                    }),
                )
                return helpers.login({ userId: id })
            }

            const regularUser = await createSignedInUser('user-active', 'user')
            const regularLinkRes = await auth.handler(
                new Request(`${origin}/api/auth/link-social`, {
                    method: 'POST',
                    headers: {
                        origin,
                        cookie: regularUser.headers.get('cookie') ?? '',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ provider: 'discord', disableRedirect: true }),
                }),
            )
            expect(regularLinkRes.status).toBe(403)

            const bannedAdmin = await createSignedInUser('admin-banned', 'admin')
            sqlite.prepare('UPDATE users SET banned = 1 WHERE id = ?').run('admin-banned')
            const bannedLinkRes = await auth.handler(
                new Request(`${origin}/api/auth/link-social`, {
                    method: 'POST',
                    headers: {
                        origin,
                        cookie: bannedAdmin.headers.get('cookie') ?? '',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ provider: 'discord', disableRedirect: true }),
                }),
            )
            expect(bannedLinkRes.status).toBe(403)

            const activeAdmin = await createSignedInUser('admin-active', 'admin')
            const adminLinkRes = await auth.handler(
                new Request(`${origin}/api/auth/link-social`, {
                    method: 'POST',
                    headers: {
                        origin,
                        cookie: activeAdmin.headers.get('cookie') ?? '',
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({
                        provider: 'discord',
                        callbackURL: '/admin/config',
                        disableRedirect: true,
                    }),
                }),
            )
            expect(adminLinkRes.status).toBe(200)
            const body = (await adminLinkRes.json()) as { url: string; redirect: boolean }
            const authUrl = new URL(body.url)
            expect(authUrl.origin).toBe('https://discord.com')
            expect(authUrl.searchParams.get('scope')).toBe('identify')
        } finally {
            sqlite.close()
        }
    })

    it('enforces admin check in account.create.before and syncs on Discord account link/unlink', async () => {
        const { sqlite, binding, db } = createTestDb()
        try {
            const { auth } = buildAuth(binding, true)
            const ctx = await auth.$context
            const helpers = ctx.test

            for (const [id, role, banned] of [
                ['normal-1', 'user', false],
                ['banned-admin-1', 'admin', true],
                ['active-admin-1', 'admin', false],
            ] as const) {
                await helpers.saveUser(
                    helpers.createUser({
                        id,
                        email: `${id}@example.test`,
                        name: id,
                        username: id.replaceAll('-', '_'),
                        displayUsername: id,
                        role,
                        banned,
                    }),
                )
            }

            await expect(
                ctx.internalAdapter.createAccount({
                    userId: 'normal-1',
                    providerId: 'discord',
                    accountId: '111111111111111111',
                }),
            ).resolves.toBeNull()
            await expect(
                ctx.internalAdapter.createAccount({
                    userId: 'banned-admin-1',
                    providerId: 'discord',
                    accountId: '222222222222222222',
                }),
            ).resolves.toBeNull()
            expect(fetchMock).not.toHaveBeenCalled()

            const created = await ctx.internalAdapter.createAccount({
                userId: 'active-admin-1',
                providerId: 'discord',
                accountId: '333333333333333333',
            })
            expect(created).not.toBeNull()
            expect(fetchMock).toHaveBeenCalledTimes(1)
            const linkPayload = parseJsonBody(
                fetchMock.mock.calls[0]?.[1] as RequestInit | undefined,
            )
            expect(linkPayload).toMatchObject({
                revision: 1,
                admins: [{ discord_user_id: '333333333333333333' }],
            })

            const [storedAccount] = await db
                .select({ id: accounts.id })
                .from(accounts)
                .where(eq(accounts.userId, 'active-admin-1'))
            expect(storedAccount).toBeDefined()
            await ctx.internalAdapter.deleteAccount(storedAccount!.id)

            expect(fetchMock).toHaveBeenCalledTimes(2)
            const unlinkPayload = parseJsonBody(
                fetchMock.mock.calls[1]?.[1] as RequestInit | undefined,
            )
            expect(unlinkPayload).toMatchObject({
                revision: 2,
                admins: [],
            })
        } finally {
            sqlite.close()
        }
    })
})
