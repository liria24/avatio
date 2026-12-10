import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import type { D1Database } from '@cloudflare/workers-types'
import { hashPassword } from 'better-auth/crypto'
import { drizzle } from 'drizzle-orm/d1'
import { getPlatformProxy } from 'wrangler'

import { getLocalD1Paths } from '../../config/localD1'
import { relations } from '../../database/relations'
import { accounts } from '../../database/schema'
import { createTestAuth } from './auth'

const sourceRoot = resolve(import.meta.dirname, '../..')
const fixtureOrigin = 'http://localhost:3000'
const fixtureParent = join(sourceRoot, '.data')
const fixturePrefix = join(fixtureParent, 'avatio-http-')
const passthroughEnv = [
    'PATH',
    'Path',
    'HOME',
    'USERPROFILE',
    'SYSTEMROOT',
    'SystemRoot',
    'TEMP',
    'TMP',
    'COMSPEC',
]
const copiedPaths = [
    'app',
    'layers',
    'server',
    'shared',
    'database',
    'drizzle',
    'config',
    'deployment',
    'scripts',
    'packages',
    'i18n',
    'public',
    'content',
    'package.json',
    'files.config.ts',
    'nuxt.config.ts',
    'vite.config.ts',
    'bunfig.toml',
]

const childEnvironment = (): NodeJS.ProcessEnv => ({
    ...Object.fromEntries(
        passthroughEnv.filter((k) => process.env[k]).map((k) => [k, process.env[k]]),
    ),
    NODE_ENV: 'development',
    CI: '1',
    VITEST: '1',
    NUXT_TELEMETRY_DISABLED: '1',
    NUXT_OG_IMAGE_SKIP_ONBOARDING: '1',
    NITRO_NO_UNIX_SOCKET: '1',
    NODE_OPTIONS: `--max-old-space-size=4096 --import=${pathToFileURL(join(sourceRoot, 'test/helpers/runtimeNetwork.mjs')).href}`,
})

const stopChild = async (child: ChildProcess) => {
    const signal = (sig: NodeJS.Signals) => {
        if (process.platform === 'win32' || !child.pid) return child.kill(sig)
        try {
            process.kill(-child.pid, sig)
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'ESRCH') throw e
        }
    }
    if (child.exitCode !== null) return signal('SIGTERM')
    const exited = new Promise<void>((r) => child.once('exit', () => r()))
    signal('SIGTERM')
    await Promise.race([exited, delay(5_000)])
    if (child.exitCode === null) {
        signal('SIGKILL')
        await exited
    }
}

export const startTestRuntime = async () => {
    const deadline = Date.now() + 110_000
    await mkdir(fixtureParent, { recursive: true })
    const root = await mkdtemp(fixturePrefix)
    if (dirname(root) !== fixtureParent || !root.startsWith(fixturePrefix))
        throw new Error('Unsafe test root')
    let child: ChildProcess | undefined
    let proxy: Awaited<ReturnType<typeof getPlatformProxy<{ APP_DB: D1Database }>>> | undefined
    const clean = async () => {
        if (child) await stopChild(child)
        await proxy?.dispose()
        await rm(root, { recursive: true, force: true })
    }
    try {
        if (
            await fetch(fixtureOrigin, { signal: AbortSignal.timeout(1_000) }).then(
                () => true,
                () => false,
            )
        )
            throw new Error('Test port 3000 is occupied; refusing to use an existing app')
        for (const p of copiedPaths)
            await cp(join(sourceRoot, p), join(root, p), { recursive: true })
        await symlink(
            join(sourceRoot, 'node_modules'),
            join(root, 'node_modules'),
            process.platform === 'win32' ? 'junction' : 'dir',
        )
        const marker = randomUUID()
        await Promise.all([
            writeFile(
                join(root, 'application.config.ts'),
                await readFile(join(root, 'nuxt.config.ts'), 'utf8'),
            ),
            writeFile(
                join(root, 'nuxt.config.ts'),
                `import application from './application.config.ts'\nexport default defineNuxtConfig({ ...application, devtools: { enabled: false }, fonts: { providers: { google: false, googleicons: false, bunny: false, fontshare: false, fontsource: false, adobe: false } }, pwa: { ...application.pwa, disable: true } })\n`,
            ),
            writeFile(join(root, '.env'), ''),
            writeFile(
                join(root, 'server/middleware/00-test-fixture.ts'),
                `import { defineEventHandler, getHeader, setResponseHeader } from 'nitro/h3'\nexport default defineEventHandler((event) => { setResponseHeader(event, 'x-avatio-test-fixture', ${JSON.stringify(marker)}); const flags = { async getBooleanValue(k: string, fb: boolean) { return k === 'item-points' ? getHeader(event, 'x-fixture-item-points') !== 'off' : fb } }; const baseEnv = getRuntimeEnv(event); const env = new Proxy(baseEnv, { get(t, p) { return p === 'FLAGS' ? flags : Reflect.get(t, p, t) } }); const ctx = event.context as { cloudflare?: Record<string, unknown> }; ctx.cloudflare = { ...ctx.cloudflare, env } })\n`,
            ),
            ...['terms', 'privacy-policy'].map(async (doc) => {
                const p = join(root, `content/ja/${doc}.md`)
                await writeFile(
                    p,
                    (await readFile(p, 'utf8'))
                        .replace(/^version:.*$/m, "version: '2020-01-01'")
                        .replace(/^effectiveDate:.*$/m, "effectiveDate: '2020-01-01'"),
                )
            }),
        ])
        const log: string[] = []
        await promisify(execFile)(
            process.execPath,
            [
                '--input-type=module',
                '--eval',
                "import { prepareLocalD1 } from './scripts/localDevelopment.ts'; prepareLocalD1()",
            ],
            { cwd: root, env: childEnvironment(), windowsHide: true },
        )
        child = spawn(
            process.execPath,
            [
                join(sourceRoot, 'node_modules/nuxt/bin/nuxt.mjs'),
                'dev',
                root,
                '--port',
                '3000',
                '--no-fork',
            ],
            {
                cwd: root,
                env: childEnvironment(),
                windowsHide: true,
                detached: process.platform !== 'win32',
                stdio: ['ignore', 'pipe', 'pipe'],
            },
        )
        for (const s of [child.stdout, child.stderr])
            s?.on('data', (c: Buffer) => log.push(c.toString()))
        let ready = false
        while (Date.now() < deadline && child.exitCode === null) {
            try {
                const res = await fetch(`${fixtureOrigin}/api/avatio/legal/status`, {
                    signal: AbortSignal.timeout(2_000),
                })
                if (
                    res.headers.get('x-avatio-test-fixture') === marker &&
                    [200, 401].includes(res.status)
                ) {
                    ready = true
                    break
                }
            } catch {
                /* Listener not ready yet. */
            }
            await delay(250)
        }
        if (!ready)
            throw new Error(`Isolated Nuxt did not become ready:\n${log.join('').slice(-12_000)}`)
        if (
            /vite:dep-scan:resolve|Failed to scan for dependencies|Missing "#components" specifier/.test(
                log.join(''),
            )
        )
            throw new Error(`Nuxt dependency discovery failed:\n${log.join('').slice(-12_000)}`)
        const paths = getLocalD1Paths(root)
        proxy = await getPlatformProxy<{ APP_DB: D1Database }>({
            configPath: paths.configPath,
            persist: { path: paths.proxyPersistencePath },
            remoteBindings: false,
        })
        const db = drizzle(proxy.env.APP_DB, { relations })
        const auth = createTestAuth(
            db,
            (await readFile(join(root, '.data/local-auth-secret'), 'utf8')).trim(),
        )
        const helpers = (await auth.$context).test
        const createUser = async (
            overrides: { role?: string; banned?: boolean; initialLegal?: boolean } = {},
        ) => {
            const suffix = randomUUID().replaceAll('-', '')
            const username = `test_${suffix.slice(0, 20)}`
            const user = await helpers.saveUser(
                helpers.createUser({
                    id: suffix,
                    email: `${suffix}@example.test`,
                    name: username,
                    username,
                    displayUsername: username,
                    role: overrides.role ?? 'user',
                    banned: overrides.banned ?? false,
                    lastAgreedToTerms: overrides.initialLegal ? null : new Date(),
                }),
            )
            const password = `Test-only-${suffix}`
            await db.insert(accounts).values({
                id: randomUUID(),
                userId: user.id,
                providerAccountId: user.id,
                providerId: 'credential',
                password: await hashPassword(password),
                createdAt: new Date(),
                updatedAt: new Date(),
            })
            const login = await helpers.login({ userId: user.id })
            return {
                ...user,
                username,
                password,
                cookies: login.cookies,
                headers: login.headers,
                session: login.session,
            }
        }
        const admin = await createUser({ role: 'admin' })
        if ((await db.query.users.findFirst({ where: { id: admin.id } }))?.role !== 'admin')
            throw new Error('Fixture admin was not created')
        return {
            root,
            db,
            admin,
            createUser,
            auth,
            clean,
            diagnostics: () => log.join(''),
            origin: fixtureOrigin,
        }
    } catch (error) {
        await clean()
        throw error
    }
}

export type TestRuntime = Awaited<ReturnType<typeof startTestRuntime>>
export type FixtureUser = Awaited<ReturnType<TestRuntime['createUser']>>
