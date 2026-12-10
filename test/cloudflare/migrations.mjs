import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const git = (args, cwd) => execFileSync('git', args, { encoding: 'utf8', cwd })
const readCommittedCloudflareMigrations = (cwd) => {
    git(['diff', '--exit-code', '--quiet', 'HEAD', '--', 'drizzle'], cwd)
    const commit = git(['rev-parse', 'HEAD'], cwd).trim()
    return git(['ls-tree', '-r', '--name-only', commit, 'drizzle'], cwd)
        .trim()
        .split('\n')
        .filter((p) => p.endsWith('/migration.sql'))
        .sort()
        .map((p) => {
            const sql = git(['show', `${commit}:${p}`], cwd)
            return {
                name: p.slice('drizzle/'.length),
                hash: createHash('sha256').update(sql).digest('hex'),
                sql,
            }
        })
}

const projectRoot = fileURLToPath(new URL('../../', import.meta.url))
assert.equal(process.argv.length, 2, 'This local migration test accepts no target or credentials')
assert.equal(Number(process.versions.node.split('.')[0]), 26)
const cliPackage = 'wrangler'
console.log(JSON.stringify({ migrationTestCli: cliPackage, nodeVersion: process.version }))

const root = await mkdtemp(join(tmpdir(), 'avatio-cloudflare-migrations-'))
const persistence = join(root, '.cloudflare', 'verification', 'copies', 'runtime')
const cli = join(projectRoot, 'node_modules', cliPackage, 'bin', 'wrangler.js')
const files = readCommittedCloudflareMigrations(projectRoot)
assert.equal(files.length, 20, 'Review migration coverage when adding committed history')
const historyDirectory = join(root, 'history')
const cutoff = files.findIndex((f) => f.name.startsWith('20260910151556_'))
const [smokeId, freshId, populatedId, failureId] = [0, 1, 2, 3].map(
    (n) => `00000000-0000-4000-8000-00000000354${n}`,
)
let successfulCommands = 0

const run = (args) =>
    new Promise((resolveOutput, reject) => {
        const child = spawn(
            process.execPath,
            [cli, ...args, '--local', '--persist-to', persistence],
            {
                cwd: root,
                stdio: ['ignore', 'pipe', 'pipe'],
                env: {
                    PATH: process.env.PATH,
                    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
                    HOME: root,
                    USERPROFILE: root,
                    XDG_CONFIG_HOME: root,
                    WRANGLER_SEND_METRICS: 'false',
                    CI: 'true',
                    NODE_OPTIONS: `--import=${new URL('../helpers/runtimeNetwork.mjs', import.meta.url).href}`,
                },
            },
        )
        let output = '',
            diagnostics = '',
            timedOut = false
        const timer = setTimeout(() => {
            timedOut = true
            child.kill('SIGKILL')
        }, 120_000)
        for (const [s, add] of [
            [child.stdout, (d) => (output += d)],
            [child.stderr, (d) => (diagnostics += d)],
        ]) {
            s.setEncoding('utf8')
            s.on('data', (d) => {
                if (Buffer.byteLength(add(d)) > 8 * 1024 * 1024) child.kill('SIGKILL')
            })
        }
        child.once('error', (err) => (clearTimeout(timer), reject(err)))
        child.once('close', (code, signal) => {
            clearTimeout(timer)
            if (timedOut) reject(new Error('Local Wrangler exceeded its 120-second command budget'))
            else if (code !== 0)
                reject(new Error(`Pinned ${cliPackage} failed (${code ?? signal}); ${diagnostics}`))
            else {
                successfulCommands++
                resolveOutput(output)
            }
        })
    })

const wranglerConfig = async (id, dir = historyDirectory) => {
    const migrationsDir = relative(root, dir).replaceAll('\\', '/')
    assert.ok(migrationsDir && !migrationsDir.startsWith('..'))
    const configPath = join(root, 'wrangler.json')
    await writeFile(
        configPath,
        JSON.stringify({
            name: 'avatio-ci-migrations',
            compatibility_date: '2026-05-26',
            d1_databases: [
                {
                    binding: 'DATABASE',
                    database_name: 'avatio-ci-migrations',
                    database_id: id,
                    migrations_dir: migrationsDir,
                    migrations_pattern: `${migrationsDir}/*/migration.sql`,
                    migrations_table: 'd1_migrations',
                },
            ],
        }),
    )
    return configPath
}
const query = async (id, sql) => {
    const res = JSON.parse(
        await run([
            'd1',
            'execute',
            'DATABASE',
            '--config',
            await wranglerConfig(id),
            '--command',
            sql,
            '--json',
        ]),
    )
    assert.ok(
        Array.isArray(res) &&
            res.length > 0 &&
            res.every((e) => e.success === true) &&
            Array.isArray(res[0].results),
    )
    return res[0].results
}
const migrate = async (id, dir = historyDirectory) =>
    run(['d1', 'migrations', 'apply', 'DATABASE', '--config', await wranglerConfig(id, dir)])
const countMigrations = async (id) =>
    (await query(id, 'SELECT count(*) AS count FROM d1_migrations'))[0].count

const ledgerSchema = {
    columns: [
        ['id', 'INTEGER', 0, null, 1],
        ['name', 'TEXT', 0, null, 0],
        ['applied_at', 'TIMESTAMP', 1, 'CURRENT_TIMESTAMP', 0],
    ],
    autoincrement: true,
    nameUnique: true,
}
const inspectLedgerSchema = (db) => ({
    columns: db
        .prepare('PRAGMA table_info(d1_migrations)')
        .all()
        .map(({ name, type, notnull, dflt_value, pk }) => [name, type, notnull, dflt_value, pk]),
    autoincrement: /\bAUTOINCREMENT\b/i.test(
        db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'd1_migrations'").get().sql,
    ),
    nameUnique: db
        .prepare('PRAGMA index_list(d1_migrations)')
        .all()
        .some((idx) => {
            const cols = db.prepare('SELECT name FROM pragma_index_info(?)').all(idx.name)
            return idx.unique === 1 && cols.length === 1 && cols[0].name === 'name'
        }),
})
const writeMigrations = async (dir, list) => {
    for (const f of list) {
        const p = join(dir, f.name)
        await mkdir(dirname(p), { recursive: true })
        await writeFile(p, f.sql)
    }
}
const requireLedger = async (id) => {
    assert.deepEqual(await query(id, 'PRAGMA quick_check'), [{ quick_check: 'ok' }])
    const rows = await query(id, 'SELECT id, name, applied_at FROM d1_migrations ORDER BY id')
    assert.deepEqual(
        rows.map((r) => r.name),
        files.map((f) => f.name),
    )
    assert.equal(new Set(rows.map((r) => r.name)).size, files.length)
    await migrate(id)
    assert.deepEqual(
        await query(id, 'SELECT id, name, applied_at FROM d1_migrations ORDER BY id'),
        rows,
    )
}
const sqliteFiles = async () =>
    (await readdir(persistence, { recursive: true }).catch(() => [])).filter((p) =>
        p.endsWith('.sqlite'),
    )

try {
    assert.ok(cutoff > 0)
    await writeMigrations(historyDirectory, files)
    await mkdir(join(persistence, 'v3'), { recursive: true })
    const smoke = join(root, 'smoke')
    await writeMigrations(smoke, [
        {
            name: '20260101000000_smoke/migration.sql',
            sql: 'CREATE TABLE smoke (id INTEGER PRIMARY KEY); INSERT INTO smoke VALUES (1);',
        },
    ])
    console.log(JSON.stringify({ migrationTestStage: 'minimal-multiple-statements' }))
    await migrate(smokeId, smoke)
    assert.deepEqual(await query(smokeId, 'SELECT id FROM smoke'), [{ id: 1 }])

    console.log(JSON.stringify({ migrationTestStage: 'immutable-historical-sql' }))
    await migrate(freshId)
    await requireLedger(freshId)
    assert.equal(await countMigrations(freshId), files.length)

    const prefix = join(root, 'prefix')
    await writeMigrations(prefix, files.slice(0, cutoff))
    await migrate(populatedId, prefix)
    await query(
        populatedId,
        "INSERT INTO users (id, name, username, display_username, email) VALUES ('fixture-owner', 'Fixture Owner', 'fixture_owner', 'Fixture Owner', 'owner@example.invalid'); INSERT INTO sessions (id, token, user_id, expires_at) VALUES ('fixture-session', 'synthetic-session', 'fixture-owner', 9999999999999); INSERT INTO setups (id, user_id, name) VALUES ('fixture-setup', 'fixture-owner', 'Fixture Setup'); INSERT INTO catalog_items (id) VALUES ('fixture-item'); INSERT INTO setup_entries (id, setup_id, item_id) VALUES ('fixture-entry', 'fixture-setup', 'fixture-item'); INSERT INTO setup_images (id, setup_id, object_key, width, height) VALUES (7, 'fixture-setup', 'setup/fixture.png', 800, 600);",
    )
    let inspected = false
    for (const candidate of await sqliteFiles()) {
        const db = new DatabaseSync(join(persistence, candidate))
        try {
            if (!db.prepare('PRAGMA table_info(setup_images)').all().length) continue
            const appRows = db.prepare('SELECT id FROM setup_images').all()
            if (appRows.length !== 1 || appRows[0].id !== 7) continue
            assert.deepEqual(inspectLedgerSchema(db), ledgerSchema)
            assert.equal(
                db.prepare('SELECT count(*) AS count FROM d1_migrations').get().count,
                cutoff,
            )
            inspected = true
        } finally {
            db.close()
        }
    }
    assert.ok(
        inspected,
        'The isolated local D1 persistence must contain the synthetic populated database',
    )
    await migrate(populatedId)
    await requireLedger(populatedId)
    assert.equal(await countMigrations(populatedId), files.length)
    assert.equal(
        (await query(populatedId, 'SELECT token FROM sessions'))[0].token,
        'synthetic-session',
    )
    assert.equal((await query(populatedId, 'SELECT stable_id FROM setup_images'))[0].stable_id, '7')
    assert.deepEqual(await query(populatedId, 'SELECT id FROM setup_entries'), [
        { id: 'fixture-entry' },
    ])
    assert.equal((await query(populatedId, 'PRAGMA foreign_keys'))[0].foreign_keys, 1)
    assert.deepEqual(await query(populatedId, 'PRAGMA foreign_key_check'), [])

    const failure = join(root, 'failure')
    const failureFile = join(failure, '20260101000000_failure', 'migration.sql')
    await mkdir(dirname(failureFile), { recursive: true })
    await writeFile(
        failureFile,
        'CREATE TABLE rollback_probe (id INTEGER PRIMARY KEY); INSERT INTO missing_table VALUES (1);',
    )
    await assert.rejects(() => migrate(failureId, failure), /Pinned wrangler failed \(1\)/)
    assert.deepEqual(
        await query(failureId, "SELECT name FROM sqlite_schema WHERE name = 'rollback_probe'"),
        [],
    )
    assert.equal(await countMigrations(failureId), 0)
    await writeFile(failureFile, 'CREATE TABLE rollback_probe (id INTEGER PRIMARY KEY);')
    await migrate(failureId, failure)
    const applied = await query(failureId, 'SELECT id, name, applied_at FROM d1_migrations')
    assert.equal(applied.length, 1)
    await migrate(failureId, failure)
    assert.deepEqual(
        await query(failureId, 'SELECT id, name, applied_at FROM d1_migrations'),
        applied,
    )
    console.log(
        JSON.stringify({
            pinnedCliLocalMigrations: cliPackage,
            successfulCommands,
            freshDatabase: true,
            populatedSyntheticDatabase: true,
            idempotent: true,
            foreignKeysPreserved: true,
            ledgerSchemaMatched: true,
            filenameOrderMatched: true,
            failedMigrationRolledBack: true,
            remoteVerified: false,
            realDataVerified: false,
            remoteMutation: false,
        }),
    )
} catch (error) {
    for (const candidate of await sqliteFiles()) {
        const db = new DatabaseSync(join(persistence, candidate), { readOnly: true })
        try {
            if (db.prepare('PRAGMA table_info(d1_migrations)').all().length)
                console.log(
                    JSON.stringify({
                        syntheticAppliedMigrations: db
                            .prepare('SELECT count(*) AS count FROM d1_migrations')
                            .get().count,
                        ledgerSchemaMatches:
                            JSON.stringify(inspectLedgerSchema(db)) ===
                            JSON.stringify(ledgerSchema),
                    }),
                )
        } finally {
            db.close()
        }
    }
    throw error
} finally {
    const target = await realpath(root)
    assert.equal(dirname(target), await realpath(tmpdir()))
    assert.ok(basename(target).startsWith('avatio-cloudflare-migrations-'))
    assert.equal(resolve(root), target)
    await rm(target, { recursive: true, force: true })
}
