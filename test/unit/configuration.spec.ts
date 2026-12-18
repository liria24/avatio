import { getStageConfig, parseAvatioStage } from '../../config/environment'
import { validateSecrets } from '../../config/secrets'

const valid = {
    NUXT_BETTER_AUTH_SECRET: 'x'.repeat(32),
    TWITTER_CLIENT_SECRET: 'twitter-secret',
}

describe('stage configuration', () => {
    it('enforces stage names, canonical secret names, redacted errors, optional proxy, and paired Discord OAuth settings', () => {
        expect(() => parseAvatioStage('')).toThrow()
        expect(() => parseAvatioStage('preview')).toThrow()
        expect([
            getStageConfig('production').production,
            getStageConfig('development').production,
        ]).toEqual([true, false])
        expect(validateSecrets(valid).success).toBe(true)

        const retired = validateSecrets({
            BETTER_AUTH_SECRET: 'synthetic-old-auth-value-123456789012345',
            TWITTER_CLIENT_SECRET: 'synthetic-twitter',
        })
        expect(retired.success).toBe(false)
        if (!retired.success)
            expect(retired.issues).toContainEqual(
                expect.objectContaining({ name: 'NUXT_BETTER_AUTH_SECRET' }),
            )

        const sensitive = 'never-print-this-secret-value'
        const bad = validateSecrets({
            NUXT_BETTER_AUTH_SECRET: sensitive,
            BOOTH_PROXY_URL: 'not-a-url',
            TWITTER_CLIENT_SECRET: sensitive,
            NUXT_APP_SECRET: sensitive,
        })
        expect(bad.success).toBe(false)
        if (!bad.success) {
            const output = JSON.stringify(bad.issues)
            expect(output).toContain('NUXT_BETTER_AUTH_SECRET')
            expect(output).toContain('BOOTH_PROXY_URL')
            expect(output).toContain('NUXT_APP_SECRET')
            expect(output).not.toContain(sensitive)
        }
        expect(validateSecrets({ ...valid, NUXT_APP_SECRET: 'x'.repeat(32) }).success).toBe(true)

        const unpairedId = validateSecrets({
            ...valid,
            BOOTH_PROXY_URL: 'https://booth-proxy.example.com',
            DISCORD_CLIENT_ID: 'discord-client-id',
        })
        expect(unpairedId.success).toBe(false)
        if (!unpairedId.success)
            expect(unpairedId.issues).toContainEqual({
                name: 'DISCORD_CLIENT_SECRET',
                reason: 'must be configured together with the Discord OAuth counterpart',
            })

        const unpairedSecret = validateSecrets({
            ...valid,
            DISCORD_CLIENT_SECRET: 'discord-client-secret',
        })
        expect(unpairedSecret.success).toBe(false)
        if (!unpairedSecret.success)
            expect(unpairedSecret.issues).toContainEqual({
                name: 'DISCORD_CLIENT_ID',
                reason: 'must be configured together with the Discord OAuth counterpart',
            })

        expect(
            validateSecrets({
                ...valid,
                DISCORD_CLIENT_ID: 'discord-client-id',
                DISCORD_CLIENT_SECRET: 'discord-client-secret',
            }).success,
        ).toBe(true)

        expect(validateSecrets(valid, 'development').success).toBe(true)
        const missingProd = validateSecrets(valid, 'production')
        expect(missingProd.success).toBe(false)
        if (!missingProd.success)
            expect(missingProd.issues.map((i) => i.name)).toEqual(['BOOTH_PROXY_URL'])
        expect(
            validateSecrets(
                { ...valid, BOOTH_PROXY_URL: 'https://booth-proxy.example.com' },
                'production',
            ).success,
        ).toBe(true)
    })
})
