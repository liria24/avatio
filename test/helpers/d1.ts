import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

import type { D1Database } from '@cloudflare/workers-types'
import { drizzle } from 'drizzle-orm/d1'

import { relations } from '../../database/relations'

export const migrationDirectories = readdirSync('drizzle').sort()
export const readMigration = (directory: string) =>
    readFileSync(join('drizzle', directory, 'migration.sql'), 'utf8')

export const applyMigration = (
    sqlite: DatabaseSync,
    directory: string,
    transform?: (sql: string) => string,
) => {
    const sql = readMigration(directory)
    sqlite.exec('BEGIN')
    try {
        sqlite.exec(transform ? transform(sql) : sql)
        sqlite.exec('COMMIT')
    } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
    }
}

export const qAll = (sqlite: DatabaseSync, sql: string, ...params: SQLInputValue[]) =>
    sqlite.prepare(sql).all(...params)
export const qOne = (sqlite: DatabaseSync, sql: string, ...params: SQLInputValue[]) =>
    sqlite.prepare(sql).get(...params)
export const qCount = (sqlite: DatabaseSync, table: string) =>
    Number((qOne(sqlite, `SELECT count(*) AS c FROM ${table}`) as { c: number }).c)

export const seedSqliteUsers = (sqlite: DatabaseSync, ids: string[], domain = 'example.com') => {
    const stmt = sqlite.prepare(
        'INSERT INTO users (id, name, username, display_username, email) VALUES (?, ?, ?, ?, ?)',
    )
    for (const id of ids) stmt.run(id, id, id, id, `${id}@${domain}`)
}

export const migrateUpTo = (before?: string) => {
    const sqlite = new DatabaseSync(':memory:')
    sqlite.exec('PRAGMA foreign_keys = ON')
    for (const dir of migrationDirectories) {
        if (before && dir >= before) break
        sqlite.exec(readMigration(dir))
    }
    return sqlite
}

const MAX_D1_SQL_BYTES = 100 * 1024
const INTERACTIVE_TX_RE = /^\s*(?:BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i

/** Exercise actual Drizzle SQL and atomic D1 batches without remote credentials. */
export const createTestD1 = () => {
    const sqlite = migrateUpTo()
    const prepare = (query: string, params: SQLInputValue[] = []) => {
        if (Buffer.byteLength(query, 'utf8') > MAX_D1_SQL_BYTES)
            throw new Error('D1 SQL statement exceeds 100 KiB limit.')
        if (INTERACTIVE_TX_RE.test(query))
            throw new Error(
                'D1 does not support interactive SQL transactions; use db.batch() instead.',
            )
        return {
            bind: (...values: SQLInputValue[]) => {
                if (values.length > 100)
                    throw new Error(
                        `D1 supports at most 100 bound parameters; received ${values.length}`,
                    )
                if (values.some((value) => value === undefined))
                    throw new Error(
                        'D1 does not support undefined bind parameters; pass null instead.',
                    )
                return prepare(query, values)
            },
            async all() {
                return {
                    success: true,
                    results: sqlite.prepare(query).all(...params),
                    meta: {
                        changes: Number(sqlite.prepare('SELECT changes() AS count').get()!.count),
                    },
                }
            },
            async raw() {
                const stmt = sqlite.prepare(query)
                stmt.setReturnArrays(true)
                return stmt.all(...params)
            },
            async first() {
                return sqlite.prepare(query).get(...params) ?? null
            },
            async run() {
                return this.all()
            },
        }
    }
    const client = {
        prepare,
        async batch(statements: ReturnType<typeof prepare>[]) {
            sqlite.exec('BEGIN')
            try {
                const results = []
                for (const statement of statements) results.push(await statement.all())
                sqlite.exec('COMMIT')
                return results
            } catch (error) {
                sqlite.exec('ROLLBACK')
                throw error
            }
        },
    }
    return { sqlite, binding: client as unknown as D1Database }
}

export const createTestDb = () => {
    const d1 = createTestD1()
    return { ...d1, db: drizzle(d1.binding, { relations }) }
}
