import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { describe, expect, it } from 'vite-plus/test'

import { secretDefinitions } from '../../config/secrets'
import { createCloudflareProcessEnvironment } from '../../scripts/cloudflareProcessEnvironment'

const execFileAsync = promisify(execFile)
const readDotenv = async (name: string) =>
    new Map(
        (await readFile(join(process.cwd(), name), 'utf8'))
            .split(/\r?\n/)
            .map((l) => l.match(/^([A-Z][A-Z0-9_]*)=["']?(.*?)["']?$/))
            .filter((m): m is RegExpMatchArray => Boolean(m))
            .map((m) => [m[1] ?? '', m[2] ?? '']),
    )

describe('stage configuration', () => {
    it('uses only declared encrypted secret names, keeps .env.keys ignored, and fails closed on bad keys', async () => {
        const [production, development] = await Promise.all([
            readDotenv('.env.production'),
            readDotenv('.env.development'),
        ])
        const declared = new Set<string>(secretDefinitions.map(({ key }) => key))
        const required = secretDefinitions.filter((s) => s.required).map(({ key }) => key)
        expect([
            production.has('DOTENV_PUBLIC_KEY_PRODUCTION'),
            development.has('DOTENV_PUBLIC_KEY_DEVELOPMENT'),
        ]).toEqual([true, true])
        for (const env of [production, development]) {
            const keys = [...env.keys()].filter((k) => !k.startsWith('DOTENV_PUBLIC_KEY')).sort()
            expect(keys.every((k) => declared.has(k))).toBe(true)
            for (const key of [...required, ...keys]) expect(env.get(key)).toMatch(/^encrypted:/)
        }
        await expect(
            execFileAsync('git', ['check-ignore', '--quiet', '.env.keys'], { cwd: process.cwd() }),
        ).resolves.toBeDefined()

        const dir = await mkdtemp(join(tmpdir(), 'avatio-dotenv-'))
        try {
            await writeFile(
                join(dir, '.env.development'),
                'NUXT_BETTER_AUTH_SECRET=encrypted:synthetic-invalid-ciphertext\n',
            )
            await expect(
                execFileAsync(
                    process.execPath,
                    [join(process.cwd(), 'scripts/checkStageConfig.ts'), 'development'],
                    {
                        cwd: dir,
                        env: { ...process.env, DOTENV_PRIVATE_KEY_DEVELOPMENT: '0'.repeat(64) },
                    },
                ),
            ).rejects.toMatchObject({
                code: 1,
                stderr: expect.stringContaining('DECRYPTION_FAILED'),
            })
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    }, 30_000)

    it.each(['production', 'development'])(
        'keeps secrets out of Nuxt configuration for %s',
        async (stage) => {
            const home = await mkdtemp(join(tmpdir(), 'avatio-config-test-'))
            try {
                const script = `
                import assert from 'node:assert/strict'
                import { loadNuxt } from '@nuxt/kit'
                const [authSecret, appSecret] = ['synthetic-build-secret-never-inline-123456789', 'synthetic-app-secret-never-inline-123456789']
                Object.assign(process.env, { NUXT_BETTER_AUTH_SECRET: authSecret, NUXT_APP_SECRET: appSecret, STAGE: ${JSON.stringify(stage)} })
                const siteUrl = process.env.STAGE === 'production' ? 'https://avatio.me' : 'https://dev.avatio.me'
                const nuxt = await loadNuxt({ cwd: process.cwd(), dev: false, ready: true, dotenv: false, envName: 'production' })
                try {
                    const rc = nuxt._nitro.options.runtimeConfig
                    const serialized = JSON.stringify(rc)
                    assert.deepEqual([rc.betterAuthSecret, rc.appSecret, rc.public.siteUrl, nuxt.options.appConfig.app.site, nuxt.options.i18n.baseUrl, rc.public.emailPasswordAuthEnabled, rc.public.twitterAuthEnabled, nuxt.options.image.provider],
                        ['', '', siteUrl, siteUrl, siteUrl, false, true, 'cloudflare'])
                    assert.equal(nuxt._nitro.options.handlers.some((h) => h.route === '/_og/d/**'), true)
                    assert.deepEqual(nuxt._nitro.options.scheduledTasks, {
                        '0 22 * * *': ['job:report', 'job:cleanup'],
                        '0 */6 * * *': ['job:sync-discord-admins'],
                    })
                    assert.equal(rc.cloudflare, undefined)
                    assert.ok(!serialized.includes(authSecret) && !serialized.includes(appSecret))
                    assert.ok(!/(secret|token|credential|proxyUrl)/i.test(JSON.stringify(rc.public)))
                } finally { await nuxt.close() }`
                await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
                    env: createCloudflareProcessEnvironment(process.env, home),
                })
            } finally {
                await rm(home, { recursive: true, force: true })
            }
        },
        30_000,
    )
})
