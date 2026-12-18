import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { getCloudflareConfig } from '../../config/cloudflare.ts'
import { createCloudflareProcessEnvironment } from '../../scripts/cloudflareProcessEnvironment.ts'

const [mode, ...extra] = process.argv.slice(2)
assert.ok(mode === 'development' || mode === 'production', 'An explicit stage is required')
const reuseOutput = extra.length === 1 && extra[0] === '--reuse-output'
assert.ok(extra.length === 0 || reuseOutput, 'Only test-only --reuse-output is accepted')
const root = fileURLToPath(new URL('../../', import.meta.url))
const config = getCloudflareConfig(mode)
const temporary = await mkdtemp(join(tmpdir(), 'avatio-cloudflare-application-'))
const cleanEnv = {
    ...createCloudflareProcessEnvironment(process.env, temporary),
    CI: 'true',
    WRANGLER_SEND_METRICS: 'false',
}
for (const key of [
    'XDG_CONFIG_HOME',
    'XDG_CACHE_HOME',
    'XDG_DATA_HOME',
    'XDG_STATE_HOME',
    'APPDATA',
    'LOCALAPPDATA',
])
    await mkdir(cleanEnv[key], { recursive: true })
for (const name of Object.keys(process.env)) delete process.env[name]
Object.assign(process.env, cleanEnv)

let miniflare
try {
    if (!reuseOutput)
        execFileSync(process.execPath, ['scripts/cloudflareBuild.ts', mode], {
            cwd: root,
            stdio: 'inherit',
            timeout: 10 * 60_000,
            env: {
                ...cleanEnv,
                CLOUDFLARE_API_TOKEN: 'synthetic-platform-token',
                CF_ACCESS_CLIENT_SECRET: 'synthetic-access-token',
            },
        })
    const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: root,
        env: cleanEnv,
        encoding: 'utf8',
    }).trim()
    const [output, server] = [resolve(root, '.output'), resolve(root, '.output/server')]
    const configPath = join(server, 'wrangler.json')
    const generated = JSON.parse(await readFile(configPath, 'utf8'))
    const assets = resolve(dirname(configPath), generated.assets.directory)
    assert.deepEqual(
        [
            generated.name,
            generated.compatibility_date,
            generated.compatibility_flags,
            generated.no_bundle,
            resolve(dirname(configPath), generated.main),
            assets,
            generated.vars,
            generated.d1_databases.length,
            generated.preview_urls,
            generated.triggers.crons,
        ],
        [
            config.name,
            '2026-05-26',
            ['no_handle_cross_request_promise_resolution', 'nodejs_compat'],
            true,
            join(server, 'index.mjs'),
            join(output, 'public'),
            { ...config.vars, AVATIO_SOURCE_SHA: sourceSha },
            1,
            false,
            ['0 22 * * *', '0 */6 * * *'],
        ],
    )
    if (mode === 'production') assert.deepEqual(generated.oidc_tokens, config.oidc_tokens)
    assert.deepEqual(generated.assets.run_worker_first, config.assets.run_worker_first)
    assert.deepEqual(
        [
            generated.d1_databases[0].database_id,
            generated.d1_databases[0].binding,
            generated.d1_databases[0].migrations_pattern,
            generated.d1_databases[0].migrations_table,
        ],
        [
            config.d1_databases[0].database_id,
            'APP_DB',
            '../../drizzle/*/migration.sql',
            'd1_migrations',
        ],
    )
    for (const key of ['kv_namespaces', 'r2_buckets', 'ratelimits', 'queues', 'send_email'])
        assert.deepEqual(generated[key], config[key])
    for (const p of ['sw.js', 'manifest.webmanifest']) await access(join(assets, p))
    assert.match(await readFile(join(assets, '_headers'), 'utf8'), /must-revalidate/)
    for (const entry of await readdir(output, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue
        const data = await readFile(join(entry.parentPath, entry.name))
        assert.ok(
            !data.includes('synthetic-platform-token') && !data.includes('synthetic-access-token'),
            'Build credentials must not reach artifacts',
        )
    }
    assert.match(
        execFileSync(
            process.execPath,
            [
                '--import',
                new URL('../helpers/runtimeNetwork.mjs', import.meta.url).href,
                join(root, 'node_modules/wrangler/bin/wrangler.js'),
                'deploy',
                '--dry-run',
                '--config',
                configPath,
                '--outdir',
                join(temporary, 'dry-run'),
            ],
            {
                cwd: temporary,
                env: cleanEnv,
                encoding: 'utf8',
                timeout: 120_000,
                maxBuffer: 16 * 1024 * 1024,
            },
        ),
        /dry-run|dry run/i,
    )

    const [
        { unstable_getMiniflareWorkerOptions },
        { Miniflare, convertV4MiniflareOptions },
        { drizzle },
        { migrate },
    ] = await Promise.all([
        import('wrangler'),
        import('miniflare'),
        import('drizzle-orm/d1'),
        import('drizzle-orm/d1/migrator'),
    ])
    const { workerOptions, externalWorkers } = unstable_getMiniflareWorkerOptions(configPath)
    const files = (await readdir(server, { recursive: true })).filter((p) =>
        /\.(mjs|js|wasm)$/.test(p),
    )
    const modules = ['index.mjs', ...files.filter((p) => p !== 'index.mjs')].map((p) => ({
        path: join(server, p),
        type: p.endsWith('.wasm') ? 'CompiledWasm' : 'ESModule',
    }))
    const secret = randomUUID() + randomUUID()
    let outboundAttempts = 0
    const outboundService = () => {
        outboundAttempts++
        throw new Error('Isolated application outbound network is forbidden')
    }
    miniflare = new Miniflare(
        convertV4MiniflareOptions({
            port: 0,
            d1Persist: false,
            kvPersist: false,
            r2Persist: false,
            workers: [
                {
                    ...workerOptions,
                    modules,
                    modulesRoot: server,
                    modulesRules: undefined,
                    bindings: {
                        ...workerOptions.bindings,
                        NUXT_BETTER_AUTH_SECRET: secret,
                        TWITTER_CLIENT_SECRET: secret,
                        NUXT_APP_SECRET: secret,
                    },
                    d1Databases: { APP_DB: 'synthetic-app-db' },
                    kvNamespaces: { CONTENT_CACHE: 'synthetic-content-cache' },
                    r2Buckets: { R2: 'synthetic-images' },
                    outboundService,
                },
                ...externalWorkers.map((w) => ({ ...w, outboundService })),
            ],
        }),
    )
    await miniflare.ready
    const database = await miniflare.getD1Database('APP_DB')
    await migrate(drizzle(database), { migrationsFolder: join(root, 'drizzle') })
    const origin = config.vars.PUBLIC_SITE_URL
    const req = (path, options) => miniflare.dispatchFetch(new URL(path, origin), options)
    const countOf = (table) =>
        database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first('count')
    const rateLimitsBefore = await countOf('rate_limits')
    for (const path of ['/sw.js', '/manifest.webmanifest']) {
        const res = await req(path, { redirect: 'error' })
        assert.equal(res.status, 200)
        assert.ok(res.headers.get('cache-control')?.includes('must-revalidate'))
        if (path === '/manifest.webmanifest') await res.json()
        else assert.ok((await res.text()).length > 0)
    }
    assert.equal(await countOf('rate_limits'), rateLimitsBefore)
    for (const path of ['/', '/en']) {
        const res = await req(path, { redirect: 'error' })
        assert.equal(res.status, 200)
        assert.equal(
            res.headers.get('set-cookie'),
            null,
            `Expected no Set-Cookie on anonymous ${path}`,
        )
        assert.match(res.headers.get('cloudflare-cdn-cache-control') ?? '', /\bpublic\b/)
        assert.ok(res.headers.get('content-type')?.includes('text/html'))
        const html = await res.text()
        assert.ok(
            !html.includes('@font-face'),
            `Expected no hoisted inline @font-face CSS on ${path}`,
        )
        assert.ok(
            Buffer.byteLength(html, 'utf8') < 200_000,
            `Expected uncompressed SSR HTML < 200 KB on ${path}`,
        )
        assert.ok(html.includes('__nuxt') && /data-ssr=["']true["']/.test(html))
        const canonical = [...html.matchAll(/<link\b[^>]*>/g)].filter(([t]) =>
            /rel="canonical"/.test(t),
        )
        assert.equal(canonical.length, 1)
        const url = new URL(canonical[0][0].match(/href="([^"]+)"/)[1])
        assert.deepEqual([url.origin, url.pathname], [origin, path])
        const graphs = [
            ...html.matchAll(
                /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
            ),
        ]
        assert.ok(graphs.length > 0)
        for (const [, g] of graphs) assert.ok(JSON.parse(g)['@context'])
        const ogImages = html.match(/<meta\b[^>]*\bproperty=["']og:image["'][^>]*>/gi) ?? []
        assert.equal(ogImages.length, 1, `Expected a single og:image on ${path}`)
    }
    for (const [path, pattern] of [
        ['/robots.txt', /User-agent:/i],
        ['/sitemap_index.xml', /<sitemapindex\b/],
    ]) {
        const res = await req(path)
        assert.equal(res.status, 200)
        assert.match(await res.text(), pattern)
    }
    for (const cookie of [
        undefined,
        'better-auth.session_token=synthetic.invalid',
        '__Secure-better-auth.session_token=synthetic.invalid',
    ]) {
        const headers = cookie ? { cookie } : {}
        const session = await req('/api/auth/get-session', { headers })
        assert.equal(session.status, 200)
        assert.ok(session.headers.get('cache-control')?.includes('no-store'))
        assert.equal(await session.json(), null)
        const priv = await req('/api/me/setups/fixture', { headers })
        assert.equal(priv.status, 401)
        assert.ok(!/\bpublic\b/.test(priv.headers.get('cache-control') ?? ''))
        await priv.arrayBuffer()
        const items = await req(`/api/items?limit=1&runtime=${randomUUID()}`, { headers })
        assert.equal(items.status, 200)
        assert.ok(items.headers.get('cache-control')?.includes('public'))
        const payload = await items.json()
        assert.ok(Array.isArray(payload.data) && 'pagination' in payload)
    }
    const unknown = await req('/en/fixture/unknown/route')
    assert.equal(unknown.status, 404)
    assert.ok(unknown.headers.get('content-type')?.includes('text/html'))
    assert.match(await unknown.text(), /404/)
    for (const path of ['sign-up/email', 'sign-in/email']) {
        const res = await req(`/api/auth/${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin },
            body: JSON.stringify({
                name: 'Synthetic User',
                username: 'synthetic_user',
                email: 'synthetic@example.test',
                password: `Synthetic-${randomUUID()}`,
            }),
        })
        assert.equal(res.status, 400)
        await res.arrayBuffer()
    }
    assert.deepEqual(
        [
            await countOf('users'),
            await countOf('sessions'),
            (await database.prepare('PRAGMA foreign_key_check').all()).results,
        ],
        [0, 0, []],
    )
    const bucket = await miniflare.getR2Bucket('R2')
    await bucket.put('isolated-probe', 'synthetic content')
    assert.equal(await (await bucket.get('isolated-probe')).text(), 'synthetic content')
    await bucket.delete('isolated-probe')
    assert.equal(await bucket.get('isolated-probe'), null)
    const worker = await miniflare.getWorker()
    const queueResult = await worker.queue(config.queues.consumers[0].queue, [
        {
            id: 'missing-lease',
            timestamp: new Date(),
            attempts: 1,
            body: { version: 2, type: 'catalog.sync-source', sourceId: 'synthetic-source' },
        },
        {
            id: 'stale-lease',
            timestamp: new Date(),
            attempts: 1,
            body: {
                version: 2,
                type: 'catalog.sync-source',
                sourceId: 'absent-source',
                leaseToken: 'obsolete-lease',
            },
        },
    ])
    assert.equal(queueResult.outcome, 'ok', JSON.stringify(queueResult))
    assert.ok(
        queueResult.retryMessages.length === 0 &&
            queueResult.explicitAcks.includes('missing-lease') &&
            queueResult.explicitAcks.includes('stale-lease'),
    )
    assert.equal((await worker.scheduled({ cron: '0 22 * * *' })).outcome, 'ok')
    assert.equal((await worker.scheduled({ cron: '0 */6 * * *' })).outcome, 'ok')
    const changelogsRes = await req('/changelogs')
    assert.equal(changelogsRes.status, 200)
    const changelogsHtml = await changelogsRes.text()
    const changelogsOgTags =
        changelogsHtml.match(/<meta\b[^>]*\bproperty=["']og:image["'][^>]*>/gi) ?? []
    assert.equal(changelogsOgTags.length, 1, 'Expected a single og:image on /changelogs')
    const ogContent = changelogsOgTags[0].match(/\bcontent=["']([^"']+)["']/i)?.[1]
    assert.ok(ogContent, 'Expected og:image content URL on /changelogs')
    const ogUrl = new URL(ogContent, origin)
    assert.ok(
        ogUrl.pathname.startsWith('/_og/'),
        `Expected signed nuxt-og-image path on /changelogs, got ${ogUrl.pathname}`,
    )
    const ogRes = await req(`${ogUrl.pathname}${ogUrl.search}`)
    assert.equal(ogRes.status, 200)
    assert.match(ogRes.headers.get('content-type') ?? '', /^image\/png\b/)
    const ogBytes = new Uint8Array(await ogRes.arrayBuffer())
    assert.deepEqual([...ogBytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47])
    const tamperedPath = ogUrl.pathname.replace(/(,|%2C)s_[^/.]+/i, '$1s_AAAAAAAAAAAAAAAA')
    assert.notEqual(tamperedPath, ogUrl.pathname)
    const tamperedOg = await req(`${tamperedPath}${ogUrl.search}`)
    assert.equal(tamperedOg.status, 403)
    await tamperedOg.arrayBuffer()
    assert.equal(outboundAttempts, 0)
    console.log(
        JSON.stringify({
            mode,
            standardNitroBuild: !reuseOutput,
            artifactReused: reuseOutput,
            wranglerDryRun: true,
            v2Workerd: true,
            ssr: true,
            pwa: true,
            seo: true,
            anonymousAuth: true,
            emailPasswordDisabled: true,
            publicD1: true,
            r2: true,
            queueLeaseChecked: true,
            cron: true,
            ogAuthorization: true,
            outboundAttempts,
        }),
    )
} finally {
    await miniflare?.dispose()
    await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
