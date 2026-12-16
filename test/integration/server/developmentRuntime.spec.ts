import { betterAuth } from 'better-auth/minimal'
import { afterEach, expect, it, vi } from 'vite-plus/test'

import { getStageConfig } from '../../../config/environment'
import { createAvatioAuthOptions } from '../../../server/auth.config'
import { createTestD1, qCount } from '../../helpers/d1'

vi.mock('@nuxtjs/better-auth/config', () => ({ defineServerAuth: (v: unknown) => v }))
afterEach(() => vi.unstubAllGlobals())

const url = 'https://dev.avatio.me'
const authOptions = () =>
    createAvatioAuthOptions({
        runtimeConfig: { public: { siteUrl: url, emailPasswordAuthEnabled: true } },
    } as Parameters<typeof createAvatioAuthOptions>[0])

it('keeps Twitter OAuth and only the typed development origin', () => {
    vi.stubGlobal('__env__', {
        STAGE: 'development',
        TWITTER_CLIENT_SECRET: 'synthetic-client-secret',
    })
    const options = authOptions()
    expect(options.emailAndPassword.enabled).toBe(false)
    expect(options.socialProviders).toMatchObject({
        twitter: {
            clientId: getStageConfig('development').twitterClientId,
            clientSecret: 'synthetic-client-secret',
        },
    })
    expect(options.trustedOrigins).toEqual([url])
})

it.each(['production', 'development'])(
    'rejects email registration in %s despite the public UI flag',
    async (stage) => {
        const { sqlite, binding } = createTestD1()
        vi.stubGlobal('__env__', { APP_DB: binding, STAGE: stage })
        const options = authOptions()
        const auth = betterAuth({
            ...options,
            baseURL: url,
            secret: 'development-test-secret-with-more-than-32-characters',
        })
        try {
            expect(options.emailAndPassword.enabled).toBe(false)
            await expect(
                auth.api.signUpEmail({
                    body: {
                        email: 'user@example.test',
                        password: 'test-password-12345',
                        name: 'User',
                        username: 'blocked_user',
                    },
                }),
            ).rejects.toThrow()
            expect(qCount(sqlite, 'users')).toBe(0)
        } finally {
            sqlite.close()
        }
    },
)
