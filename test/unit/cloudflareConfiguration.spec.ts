import { getBuildEnvironment } from '../../config/build'
import { getCloudflareConfig } from '../../config/cloudflare'
import { getStageConfig } from '../../config/environment'
import { getRequiredSecretsForStage } from '../../config/secrets'

describe('reviewed Worker target configuration', () => {
    it.each(['development', 'production'])(
        'retains the %s resources and runtime contract',
        (stage) => {
            const config = getCloudflareConfig(stage)
            const runtime = getStageConfig(stage)
            expect(config).toMatchObject({
                name: runtime.infrastructure.appDatabase,
                vars: { STAGE: stage },
                routes: [{ pattern: new URL(runtime.siteUrl).host, custom_domain: true }],
                d1_databases: [
                    expect.objectContaining({
                        binding: 'APP_DB',
                        database_name: runtime.infrastructure.appDatabase,
                        migrations_dir: '../../drizzle',
                        migrations_pattern: '../../drizzle/*/migration.sql',
                        migrations_table: 'd1_migrations',
                    }),
                ],
                r2_buckets: [{ binding: 'R2', bucket_name: runtime.infrastructure.bucket }],
                queues: {
                    consumers: [
                        {
                            queue: runtime.infrastructure.queue,
                            max_batch_size: 10,
                            max_batch_timeout: 5,
                            max_retries: 3,
                            dead_letter_queue: `${runtime.infrastructure.queue}-dlq`,
                        },
                    ],
                },
                triggers: { crons: ['0 22 * * *', '0 */6 * * *'] },
                compatibility_date: '2026-05-26',
                compatibility_flags: [
                    'no_handle_cross_request_promise_resolution',
                    'nodejs_compat',
                ],
                workers_dev: false,
                preview_urls: false,
            })
            expect(config.secrets.required).toContain('NUXT_BETTER_AUTH_SECRET')
            expect(config.vars).not.toHaveProperty('NUXT_BETTER_AUTH_SECRET')
            expect(getBuildEnvironment({ STAGE: stage }, false)).toMatchObject({
                siteUrl: runtime.siteUrl,
                twitterAuthEnabled: true,
                emailPasswordAuthEnabled: false,
            })
        },
    )

    it('keeps retained development resources separate from production', () => {
        const [dev, prod] = [getCloudflareConfig('development'), getCloudflareConfig('production')]
        expect(dev.d1_databases[0]?.database_id).toBe('1ecd2ac8-1fbf-451b-a985-0f5647654f6d')
        expect(prod.d1_databases[0]?.database_id).toBe('3e7627f7-08e9-4875-875d-073c9ff0815e')
        for (const key of [
            'name',
            'd1_databases',
            'kv_namespaces',
            'r2_buckets',
            'flagship',
            'ratelimits',
        ] as const)
            expect(dev[key]).not.toEqual(prod[key])
        expect(dev.send_email[0]).toMatchObject({
            allowed_sender_addresses: ['hello@avatio.me'],
            allowed_destination_addresses: ['hello@liria.me'],
        })
        expect(dev.secrets.required).toEqual(getRequiredSecretsForStage('development'))
        expect(prod.secrets.required).toEqual(getRequiredSecretsForStage('production'))
        expect(prod.secrets.required).not.toContain('LIRIA_DISCORD_ENDPOINT')
        expect(prod.secrets.required).not.toContain('LIRIA_DISCORD_ACCESS_TOKEN')
        expect('oidc_tokens' in prod ? prod.oidc_tokens : undefined).toEqual([
            { binding: 'LIRIA_OIDC', audience: 'https://discord.liria.me' },
        ])
        expect('oidc_tokens' in dev).toBe(false)
        expect(Object.keys(dev.vars).some((name) => /ANALYTICS|SEARCH_CONSOLE/.test(name))).toBe(
            false,
        )
    })

    it('fails closed on unknown stages, retired previews and mismatched build URLs', () => {
        expect(() => getCloudflareConfig('preview')).toThrow('Stage')
        expect(() => getBuildEnvironment({ STAGE: 'staging' }, false)).toThrow('Stage')
        for (const env of [
            { STAGE: 'development', PREVIEW_NAME: 'development' },
            { STAGE: 'development', PUBLIC_SITE_URL: 'https://avatio.me' },
            { STAGE: 'production', R2_PUBLIC_BASE_URL: 'https://images-dev.avatio.me' },
        ])
            expect(() => getBuildEnvironment(env, false)).toThrow()
        expect(getBuildEnvironment({}, true)).toMatchObject({
            siteUrl: 'http://localhost:3000',
            emailPasswordAuthEnabled: true,
        })
    })
})
