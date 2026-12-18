import type { DatabaseSync } from 'node:sqlite'

import { setupDraftContentSchema } from '@avatio/core/setups'
import { diffSchema, getExpectedSchema } from '@better-auth/core/db/internal'
import { drizzleAdapter } from '@better-auth/drizzle-adapter/relations-v2'
import { betterAuth } from 'better-auth/minimal'
import { getTableColumns, is, Table } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import * as schema from '../../../database/schema'
import { authSchemaOptions } from '../../../server/utils/authSchemaOptions'
import {
    applyMigration,
    createTestDb,
    migrateUpTo,
    migrationDirectories,
    qAll,
    qCount,
    qOne,
    readMigration,
    seedSqliteUsers,
} from '../../helpers/d1'

const parseMigratedDraftContent = (db: DatabaseSync, raw: unknown) => {
    const parsed = JSON.parse(String(raw)) as Record<string, unknown>
    const row = qOne(
        db,
        "SELECT json_type(json_set('{}', '$.a', (SELECT json_group_array(1))), '$.a') AS type",
    ) as { type?: string }
    return row.type === 'text' && typeof parsed.items === 'string'
        ? { ...parsed, items: JSON.parse(parsed.items) as unknown }
        : parsed
}
const seedUser = (db: DatabaseSync, id = 'owner', email = `${id}@example.com`) =>
    db
        .prepare(
            'INSERT INTO users (id, name, username, display_username, email) VALUES (?, ?, ?, ?, ?)',
        )
        .run(id, id, id, id, email)
const fkOk = (db: DatabaseSync) => expect(qAll(db, 'PRAGMA foreign_key_check')).toEqual([])
const applyFrom = (db: DatabaseSync, start: string) => {
    for (const d of migrationDirectories.filter((m) => m >= start)) applyMigration(db, d)
}
const masterNames = (db: DatabaseSync, type: 'table' | 'index') =>
    qAll(db, 'SELECT name FROM sqlite_master WHERE type = ?', type).map((r) => String(r.name))

describe('D1 migrations and schema contracts', () => {
    let db: DatabaseSync | undefined
    const open = (before?: string) => (db?.close(), (db = migrateUpTo(before)))
    afterEach(() => {
        db?.close()
        db = undefined
    })

    it('preserves auth data and provider-scoped accounts through 1.7.3 migration', () => {
        const authDir = '20260906124049_better-auth-1-7-3'
        const sqlite = open(authDir)
        seedSqliteUsers(sqlite, ['auth-user'])
        sqlite.exec(
            "INSERT INTO accounts (id, issuer, provider_account_id, provider_id, user_id, access_token, refresh_token, created_at, updated_at) VALUES ('old-account', 'https://api.twitter.com', 'provider-user', 'twitter', 'auth-user', 'existing-access', 'existing-refresh', 1, 2); INSERT INTO sessions (id, token, user_id, expires_at) VALUES ('old-session', 'existing-session', 'auth-user', 9999999999999);",
        )
        applyMigration(sqlite, authDir)
        expect(qOne(sqlite, 'SELECT * FROM accounts WHERE id = ?', 'old-account')).toMatchObject({
            issuer: 'https://api.twitter.com',
            provider_account_id: 'provider-user',
            provider_id: 'twitter',
            user_id: 'auth-user',
            access_token: 'existing-access',
            refresh_token: 'existing-refresh',
            created_at: 1,
            updated_at: 2,
        })
        expect(qOne(sqlite, 'SELECT token FROM sessions')).toMatchObject({
            token: 'existing-session',
        })
        const insert = sqlite.prepare(
            "INSERT INTO accounts (id, provider_account_id, provider_id, user_id, created_at, updated_at) VALUES (?, 'provider-user', ?, 'auth-user', 3, 4)",
        )
        insert.run('new-account', 'credential')
        expect(() => insert.run('dup', 'twitter')).toThrow(/UNIQUE constraint failed/)
        fkOk(sqlite)
    })

    it('migrates report IDs and enforces catalog mapping during contract transition', () => {
        const [prepare, backfill] = [
            '20260908022206_prepare_catalog_report_contract',
            '20260908022217_backfill_catalog_report_ids',
        ]
        const sqlite = open(prepare)
        seedSqliteUsers(sqlite, ['reporter'])
        sqlite.exec(
            "INSERT INTO items (id, platform, name, category) VALUES ('123', 'booth', 'Avatar', 'avatar'); INSERT INTO catalog_items (id) VALUES ('catalog'); INSERT INTO item_sources (id, item_id, provider_key, external_id, canonical_url, display_name) VALUES ('source', 'catalog', 'booth', '123', 'https://booth.pm/items/123', 'Avatar'); INSERT INTO item_reports (id, reporter_id, item_id, comment) VALUES (41, 'reporter', '123', 'Keep report');",
        )
        applyMigration(sqlite, prepare)
        applyMigration(sqlite, backfill)
        expect(
            qOne(sqlite, 'SELECT id, item_id, catalog_item_id, comment FROM item_reports'),
        ).toEqual({ id: 41, item_id: '123', catalog_item_id: 'catalog', comment: 'Keep report' })
        sqlite.exec(
            "INSERT INTO item_reports (reporter_id, item_id) VALUES ('reporter', '123'); INSERT INTO item_reports (reporter_id, catalog_item_id) VALUES ('reporter', 'catalog'); INSERT INTO items (id, platform, name, category) VALUES ('unmapped', 'booth', 'Unmapped', 'avatar');",
        )
        expect(qAll(sqlite, 'SELECT catalog_item_id FROM item_reports ORDER BY id')).toEqual(
            Array.from({ length: 3 }, () => ({ catalog_item_id: 'catalog' })),
        )
        expect(() =>
            sqlite.exec(
                "INSERT INTO item_reports (reporter_id, item_id) VALUES ('reporter', 'unmapped')",
            ),
        ).toThrow('Missing CatalogItem for report')
        expect(qCount(sqlite, 'item_reports')).toBe(3)
        fkOk(sqlite)
    })

    it('preserves drafts and image refs across transactional schema and content migrations', () => {
        const start = '20260830123630_normal_piledriver'
        const sqlite = open(start)
        seedSqliteUsers(sqlite, ['draft-owner'])
        sqlite.exec(`INSERT INTO setups (id, user_id, name) VALUES ('draft-setup', 'draft-owner', 'Setup');
            INSERT INTO idempotency_requests (id, scope, route, key, request_hash, lease_expires_at, expires_at) VALUES ('draft-request', 'draft-owner', '/api/setup-drafts', 'key', 'hash', 1, 2);
            INSERT INTO setup_drafts (id, user_id, setup_id, idempotency_request_id, content) VALUES ('draft', 'draft-owner', 'draft-setup', 'draft-request', '{"name":"Draft","images":["https://images.avatio.me/setup/draft.png"],"tags":[{"tag":"avatar"}]}');
            INSERT INTO setup_draft_images (id, setup_draft_id, object_key) VALUES ('draft-image', 'draft', 'setup/draft.png');`)
        applyFrom(sqlite, start)
        const draft = qOne(sqlite, 'SELECT * FROM setup_drafts WHERE id = ?', 'draft')
        expect(draft).toMatchObject({
            user_id: 'draft-owner',
            setup_id: 'draft-setup',
            revision: 1,
        })
        expect(draft).not.toHaveProperty('idempotency_request_id')
        expect(
            setupDraftContentSchema.parse(parseMigratedDraftContent(sqlite, draft?.content)),
        ).toMatchObject({
            name: 'Draft',
            images: ['https://images.avatio.me/setup/draft.png'],
            tags: ['avatar'],
        })
        expect(qAll(sqlite, 'SELECT * FROM setup_draft_images')).toEqual([
            { id: 'draft-image', setup_draft_id: 'draft', object_key: 'setup/draft.png' },
        ])
        fkOk(sqlite)
        sqlite.exec("DELETE FROM setups WHERE id = 'draft-setup'")
        expect([
            qAll(sqlite, 'SELECT * FROM setup_drafts'),
            qAll(sqlite, 'SELECT * FROM setup_draft_images'),
        ]).toEqual([[], []])
    })

    it('contracts legacy tables atomically and rolls back on failure while preserving v2 data', () => {
        const contract = '20260908033156_contract_catalog_and_preserve_data'
        const sqlite = open(contract)
        seedSqliteUsers(sqlite, ['owner'])
        sqlite.exec(`INSERT INTO accounts (id, issuer, provider_account_id, provider_id, user_id, access_token, refresh_token, created_at, updated_at) VALUES ('account', 'old-issuer', 'provider-user', 'twitter', 'owner', 'test-access', 'test-refresh', 1, 2);
            INSERT INTO sessions (id, token, user_id, expires_at) VALUES ('session', 'test-session', 'owner', 9999999999999);
            INSERT INTO shops (id, platform, name) VALUES ('creator', 'booth', 'Creator');
            INSERT INTO user_shops (user_id, shop_id) VALUES ('owner', 'creator');
            INSERT INTO user_shop_verifications (id, code, user_id) VALUES ('old-challenge', 'old-code', 'owner');
            INSERT INTO items (id, platform, name, category, shop_id) VALUES ('123', 'booth', 'Avatar', 'avatar', 'creator');
            INSERT INTO catalog_items (id, display_name_override, category_override, category_override_origin) VALUES ('catalog', 'Curated', 'hair', 'manual');
            INSERT INTO item_sources (id, item_id, provider_key, external_id, canonical_url, display_name) VALUES ('source', 'catalog', 'booth', '123', 'https://booth.pm/items/123', 'Avatar');
            INSERT INTO publishers (id, display_name_override) VALUES ('publisher', 'Creator');
            INSERT INTO publisher_sources (id, publisher_id, provider_key, external_id, canonical_url, name) VALUES ('publisher-source', 'publisher', 'booth', 'creator', 'https://creator.booth.pm', 'Creator');
            INSERT INTO publisher_source_ownerships (id, user_id, publisher_source_id, method, verified_at) VALUES ('ownership', 'owner', 'publisher-source', 'profile-link', 1);
            INSERT INTO user_publishers (id, user_id, publisher_id) VALUES ('user-publisher', 'owner', 'publisher');
            INSERT INTO setups (id, user_id, name, public) VALUES ('174', 'owner', 'Private', 0);
            INSERT INTO setup_items (id, setup_id, item_id, note) VALUES ('legacy-entry', '174', '123', 'Legacy note');
            INSERT INTO setup_item_shapekeys (setup_item_id, name, value) VALUES ('legacy-entry', 'Smile', 0.25);
            INSERT INTO setup_entries (id, setup_id, item_id, category_override, note, unsupported) VALUES ('entry', '174', 'catalog', 'avatar', 'Keep entry note', 1);
            INSERT INTO setup_entry_shapekeys (id, setup_entry_id, name, value) VALUES (1, 'entry', 'Smile', 0.75);
            INSERT INTO item_reports (id, reporter_id, item_id, comment, name_error) VALUES (41, 'owner', '123', 'Keep report', 1);`)
        const content = {
            public: false,
            name: 'Keep draft',
            description: 'Keep description',
            images: ['https://images.avatio.me/setup/draft.png'],
            imageMetadata: {},
            tags: ['tag'],
            coauthors: [],
            items: [
                {
                    itemId: '123',
                    category: 'avatar',
                    note: 'Keep note',
                    unsupported: false,
                    shapekeys: [{ name: 'Smile', value: 0.25 }],
                },
                { itemId: 'catalog', category: 'tool', note: '', unsupported: true, shapekeys: [] },
                {
                    itemId: 'unresolved-reference',
                    category: 'other',
                    note: 'Keep unresolved entry',
                    unsupported: false,
                    shapekeys: [],
                },
            ],
        }
        sqlite
            .prepare(
                'INSERT INTO setup_drafts (id, user_id, setup_id, content, revision) VALUES (?, ?, ?, ?, ?)',
            )
            .run('draft', 'owner', '174', JSON.stringify(content), 3)
        sqlite.exec(
            "INSERT INTO setup_draft_images (id, setup_draft_id, object_key) VALUES ('draft-image', 'draft', 'setup/draft.png')",
        )
        const images = qAll(sqlite, 'SELECT * FROM setup_draft_images')
        const preserved = [
            'sessions',
            'setups',
            'setup_entries',
            'setup_entry_shapekeys',
            'catalog_items',
            'item_sources',
            'publishers',
            'publisher_sources',
            'publisher_source_ownerships',
            'user_publishers',
        ]
        const snapshot = () => preserved.map((t) => qAll(sqlite, `SELECT * FROM ${t}`))
        const preservedRows = snapshot()

        expect(() =>
            applyMigration(sqlite, contract, (s) =>
                s.replace(
                    '-- END GENERATED SCHEMA DDL',
                    'INSERT INTO _catalog_contract_check VALUES (1);',
                ),
            ),
        ).toThrow(/CHECK constraint/)
        expect(qAll(sqlite, 'SELECT * FROM setup_draft_images')).toEqual(images)
        expect(qOne(sqlite, 'SELECT issuer FROM accounts')).toMatchObject({ issuer: 'old-issuer' })
        expect(qOne(sqlite, 'SELECT item_id FROM item_reports')).toMatchObject({ item_id: '123' })

        applyMigration(sqlite, contract)
        expect(qAll(sqlite, 'SELECT * FROM setup_draft_images')).toEqual(images)
        expect(snapshot()).toEqual(preservedRows)
        expect(qOne(sqlite, 'SELECT * FROM accounts')).toMatchObject({
            id: 'account',
            provider_account_id: 'provider-user',
            provider_id: 'twitter',
            user_id: 'owner',
            access_token: 'test-access',
            refresh_token: 'test-refresh',
            created_at: 1,
            updated_at: 2,
        })
        expect(qOne(sqlite, 'SELECT * FROM item_reports')).toMatchObject({
            id: 41,
            reporter_id: 'owner',
            catalog_item_id: 'catalog',
            comment: 'Keep report',
            name_error: 1,
        })
        const draft = qOne(sqlite, 'SELECT content, revision FROM setup_drafts')
        expect(draft?.revision).toBe(3)
        expect(parseMigratedDraftContent(sqlite, draft?.content)).toEqual({
            ...content,
            items: content.items.map((item, i) =>
                i === 0 ? { ...item, itemId: 'catalog' } : item,
            ),
        })
        fkOk(sqlite)
        const tables = masterNames(sqlite, 'table')
        for (const dropped of [
            'items',
            'shops',
            'item_category_overrides',
            'setup_items',
            'setup_item_shapekeys',
            'user_shops',
            'user_shop_verifications',
            'catalog_migration_runs',
        ])
            expect(tables).not.toContain(dropped)
        expect(
            tables.some((n) => n.startsWith('_contract_') || n === '_catalog_contract_check'),
        ).toBe(false)
    })

    it.each(['20260910151556', '20261002210002_setup-image-stable-id-backfill'])(
        'preserves populated setup images when upgrading from before %s',
        (cutoff) => {
            const backfill = '20261002210002_setup-image-stable-id-backfill'
            const sqlite = open(cutoff)
            seedSqliteUsers(sqlite, ['owner'])
            sqlite.exec(`INSERT INTO setups (id, user_id, name) VALUES ('setup', 'owner', 'Setup'); INSERT INTO catalog_items (id) VALUES ('item'); INSERT INTO setup_entries (id, setup_id, item_id) VALUES ('entry', 'setup', 'item');
                INSERT INTO setup_images (id, setup_id, object_key, width, height, theme_colors, content_type, size, etag, created_at) VALUES (7, 'setup', 'setup/legacy.png', 800, 600, '["#123456"]', 'image/png', 123, 'etag', 456);`)
            if (cutoff === backfill)
                sqlite.exec(
                    "UPDATE setup_images SET position = 1 WHERE id = 7; INSERT INTO setup_images (id, stable_id, setup_id, position, object_key, width, height) VALUES (8, 'existing-id', 'setup', 0, 'setup/existing.png', 640, 480); INSERT INTO setup_image_points (id, setup_id, image_id, setup_entry_id, x, y) VALUES ('legacy-point', 'setup', '7', 'entry', 0.25, 0.75), ('existing-point', 'setup', 'existing-id', 'entry', 0.5, 0.5);",
                )
            const before = qAll(sqlite, 'SELECT * FROM setup_images ORDER BY id')
            const points =
                cutoff === backfill
                    ? qAll(sqlite, 'SELECT * FROM setup_image_points ORDER BY id')
                    : []
            applyFrom(sqlite, cutoff)
            expect(qAll(sqlite, 'SELECT * FROM setup_images ORDER BY id')).toEqual(
                before.map((r) => ({ position: 0, ...r, stable_id: r.stable_id ?? String(r.id) })),
            )
            expect(qAll(sqlite, 'SELECT * FROM setup_image_points ORDER BY id')).toEqual(points)
            fkOk(sqlite)
            applyMigration(sqlite, backfill)
            expect(qOne(sqlite, 'SELECT stable_id FROM setup_images WHERE id = 7')).toEqual({
                stable_id: '7',
            })
            expect(() =>
                sqlite.exec(
                    "INSERT INTO setup_images (setup_id, object_key, width, height) VALUES ('setup', 'new', 1, 1)",
                ),
            ).toThrow(/NOT NULL/)
            expect(() =>
                sqlite.exec(
                    "INSERT INTO setup_images (stable_id, setup_id, object_key, width, height) VALUES ('7', 'setup', 'new', 1, 1)",
                ),
            ).toThrow(/UNIQUE/)
        },
    )

    it('fails and rolls back a setup_images stable_id backfill collision without renumbering', () => {
        const backfill = '20261002210002_setup-image-stable-id-backfill'
        const sqlite = open(backfill)
        seedSqliteUsers(sqlite, ['owner'])
        sqlite.exec(
            "INSERT INTO setups (id, user_id, name) VALUES ('setup', 'owner', 'Setup'); INSERT INTO setup_images (id, stable_id, setup_id, object_key, width, height) VALUES (6, NULL, 'setup', 'a', 1, 1), (7, NULL, 'setup', 'b', 1, 1), (8, '7', 'setup', 'c', 1, 1);",
        )
        const before = qAll(sqlite, 'SELECT * FROM setup_images')
        expect(() => applyMigration(sqlite, backfill)).toThrow(/UNIQUE/)
        expect(qAll(sqlite, 'SELECT * FROM setup_images')).toEqual(before)
        fkOk(sqlite)
    })

    it('adds auth uniqueness without rebuilding parents or altering duplicate data', () => {
        const target = migrationDirectories.find((n) => n.endsWith('_auth-unique-indexes'))!
        const sqlite = open(target)
        seedUser(sqlite, 'owner', 'shared@example.test')
        seedUser(sqlite, 'duplicate', 'shared@example.test')
        sqlite.exec(
            "INSERT INTO sessions (id, token, user_id, expires_at) VALUES ('session', 'synthetic', 'owner', 9999999999999); INSERT INTO setups (id, name, user_id) VALUES ('setup', 'Setup', 'owner'); INSERT INTO user_settings (id, user_id) VALUES ('settings', 'owner');",
        )
        expect(() => applyMigration(sqlite, target)).toThrow(/UNIQUE constraint/)
        expect(qCount(sqlite, 'users')).toBe(2)
        expect(
            qOne(sqlite, "SELECT name FROM sqlite_schema WHERE name = 'user_email_index'"),
        ).toBeDefined()
        expect(
            qOne(
                sqlite,
                "SELECT name FROM sqlite_schema WHERE name = 'user_settings_user_id_unique'",
            ),
        ).toBeUndefined()
        sqlite.exec(
            "UPDATE users SET email = 'other@example.test' WHERE id = 'duplicate'; INSERT INTO user_settings (id, user_id) VALUES ('dup-settings', 'owner');",
        )
        expect(() => applyMigration(sqlite, target)).toThrow(/UNIQUE constraint/)
        expect(qCount(sqlite, 'user_settings')).toBe(2)
        sqlite.exec("DELETE FROM user_settings WHERE id = 'dup-settings'")
        applyMigration(sqlite, target)
        expect(qOne(sqlite, 'SELECT token FROM sessions')).toMatchObject({ token: 'synthetic' })
        expect(qOne(sqlite, 'SELECT id FROM setups')).toMatchObject({ id: 'setup' })
        fkOk(sqlite)
        expect(() =>
            sqlite.exec("UPDATE users SET email = 'shared@example.test' WHERE id = 'duplicate'"),
        ).toThrow(/UNIQUE constraint/)
        expect(() =>
            sqlite.exec("INSERT INTO user_settings (id, user_id) VALUES ('again', 'owner')"),
        ).toThrow(/UNIQUE constraint/)
    })

    it('applies performance indexes (#19) and catalog FTS5 + triggers (#20) on populated data', () => {
        const [perfIdx, fts] = ['20261206224520_performance-indexes', '20261206224812_catalog-fts5']
        const sqlite = open(perfIdx)
        seedSqliteUsers(sqlite, ['owner'])
        sqlite.exec(`INSERT INTO publishers (id, display_name_override) VALUES ('pub-1', 'Alpha Studio');
            INSERT INTO publisher_sources (id, publisher_id, provider_key, external_id, canonical_url, name) VALUES ('ps-1', 'pub-1', 'booth', 'alpha', 'https://alpha.booth.pm', 'Alpha Shop');
            INSERT INTO catalog_items (id, display_name_override) VALUES ('item-1', 'Curated Coat');
            INSERT INTO item_sources (id, item_id, publisher_source_id, provider_key, external_id, canonical_url, "primary", display_name, metadata) VALUES ('src-1', 'item-1', 'ps-1', 'booth', '100', 'https://booth.pm/items/100', 1, 'Winter Jacket', '{"tags":["coat"]}'), ('src-2', 'item-1', 'ps-1', 'github', 'owner/repo', 'https://github.com/owner/repo', 0, 'Mirror Name', '{}');
            INSERT INTO setups (id, user_id, name, public) VALUES ('setup-1', 'owner', 'Warm Setup', 1);
            INSERT INTO setup_entries (id, setup_id, item_id, position) VALUES ('entry-1', 'setup-1', 'item-1', 0);
            INSERT INTO setup_images (stable_id, setup_id, position, object_key, width, height) VALUES ('img-1', 'setup-1', 0, 'setup/a.png', 100, 100);
            INSERT INTO notifications (id, user_id, type, payload) VALUES ('n-1', 'owner', 'info', '{}');
            INSERT INTO bookmarks (user_id, setup_id) VALUES ('owner', 'setup-1');`)
        applyMigration(sqlite, perfIdx)
        const indexes = new Set(masterNames(sqlite, 'index'))
        for (const dropped of [
            'notifications_user_id_index',
            'setups_id_index',
            'setup_entries_setup_id_idx',
            'bookmarks_user_id_index',
        ])
            expect(indexes.has(dropped)).toBe(false)
        for (const added of [
            'notifications_user_created_idx',
            'notifications_user_unread_idx',
            'item_sources_primary_avail_pop_idx',
            'setups_public_visible_created_idx',
            'setup_entries_setup_position_idx',
            'setup_images_setup_position_idx',
        ])
            expect(indexes.has(added)).toBe(true)

        applyMigration(sqlite, fts)
        const ftsMatch = (q: string) =>
            qAll(
                sqlite,
                'SELECT item_id FROM catalog_items_fts WHERE catalog_items_fts MATCH ?',
                q,
            ).map((r) => String(r.item_id))
        for (const term of ['Jacket', 'Curated', 'Alpha', 'coat'])
            expect(ftsMatch(term)).toEqual(['item-1'])
        expect(ftsMatch('Mirror')).toEqual([])
        for (const [sql, hit, miss] of [
            [
                "UPDATE catalog_items SET display_name_override = 'Renamed Parka' WHERE id = 'item-1'",
                'Parka',
                'Curated',
            ],
            ["UPDATE publisher_sources SET name = 'Beta Works' WHERE id = 'ps-1'", 'Beta', 'Alpha'],
            [
                "UPDATE item_sources SET display_name = 'Summer Vest' WHERE id = 'src-1'",
                'Summer',
                'Jacket',
            ],
        ] as const) {
            sqlite.exec(sql)
            expect([ftsMatch(hit), ftsMatch(miss)]).toEqual([['item-1'], []])
        }
        sqlite.exec(
            "INSERT INTO catalog_items (id) VALUES ('item-2'); INSERT INTO item_sources (id, item_id, provider_key, external_id, canonical_url, \"primary\", display_name) VALUES ('src-3', 'item-2', 'booth', '200', 'https://booth.pm/items/200', 1, 'Galaxy Hair');",
        )
        expect(ftsMatch('Galaxy')).toEqual(['item-2'])
        sqlite.exec("DELETE FROM item_sources WHERE id = 'src-3'")
        expect(ftsMatch('Galaxy')).toEqual([])
        sqlite.exec(
            "INSERT INTO catalog_items_fts (item_id, display_name, display_name_override, publisher_name, metadata) VALUES ('item-2', 'Orphaned Hair', '', '', '')",
        )
        expect(ftsMatch('Orphaned')).toEqual(['item-2'])
        sqlite.exec("DELETE FROM catalog_items WHERE id = 'item-2'")
        expect(ftsMatch('Orphaned')).toEqual([])
        fkOk(sqlite)
    })

    it('enforces uniqueness, cascades, atomic batch rollback, JSON/LIKE round-trip, and legacy draft v2', () => {
        const sqlite = open()
        expect(
            qAll(sqlite, 'PRAGMA table_info(setup_images)').find((r) => r.name === 'stable_id'),
        ).toMatchObject({ notnull: 1 })
        const insertReq = sqlite.prepare(
            "INSERT INTO idempotency_requests (id, scope, route, key, request_hash, lease_expires_at, expires_at) VALUES (?, 'user:1', '/api/feedbacks', 'key', 'hash', 1, 2)",
        )
        insertReq.run('request-1')
        expect(() => insertReq.run('request-2')).toThrow(/UNIQUE constraint failed/)
        sqlite.exec('BEGIN')
        try {
            sqlite.exec(
                "INSERT INTO feedbacks (id, fingerprint, comment, submission_token) VALUES ('fb-1', 'fp', 'first', 'dup-token'), ('fb-2', 'fp', 'second', 'dup-token')",
            )
            sqlite.exec('COMMIT')
        } catch {
            sqlite.exec('ROLLBACK')
        }
        expect(qCount(sqlite, 'feedbacks')).toBe(0)

        const now = Date.now()
        sqlite
            .prepare(
                "INSERT INTO users (id, name, username, display_username, email, email_verified, created_at, updated_at, links) VALUES ('user-1', 'Test User', 'test_user', 'Test User', 'test@example.com', 1, ?, ?, ?)",
            )
            .run(now, now, JSON.stringify(['https://example.com']))
        seedSqliteUsers(sqlite, ['user-2'])
        expect(
            qOne(
                sqlite,
                "SELECT email_verified, created_at, links FROM users WHERE name LIKE '%test%'",
            ),
        ).toEqual({
            email_verified: 1,
            created_at: now,
            links: JSON.stringify(['https://example.com']),
        })
        const follow = sqlite.prepare(
            'INSERT INTO follow_users (user_id, target_user_id) VALUES (?, ?)',
        )
        follow.run('user-1', 'user-2')
        expect(() => follow.run('user-1', 'user-2')).toThrow(/UNIQUE constraint failed/)

        sqlite.exec(
            "INSERT INTO catalog_items (id) VALUES ('point-item'); INSERT INTO setups (id, user_id, name) VALUES ('point-setup', 'user-1', 'Points'); INSERT INTO setup_entries (id, item_id, setup_id, position) VALUES ('point-entry', 'point-item', 'point-setup', 2); INSERT INTO setup_images (stable_id, setup_id, position, object_key, width, height) VALUES ('stable-image', 'point-setup', 1, 'setup/point.png', 800, 600); INSERT INTO setup_image_points (id, setup_id, image_id, setup_entry_id, x, y) VALUES ('point', 'point-setup', 'stable-image', 'point-entry', 0.25, 0.75);",
        )
        expect(qOne(sqlite, 'SELECT * FROM setup_image_points')).toMatchObject({
            id: 'point',
            image_id: 'stable-image',
            setup_entry_id: 'point-entry',
            x: 0.25,
            y: 0.75,
        })
        sqlite.exec("DELETE FROM setup_entries WHERE id = 'point-entry'")
        expect(qAll(sqlite, 'SELECT * FROM setup_image_points')).toEqual([])

        const draftId = '00000000-0000-4000-8000-000000000001'
        sqlite.prepare('INSERT INTO setup_drafts (id, user_id, content) VALUES (?, ?, ?)').run(
            draftId,
            'user-1',
            JSON.stringify({
                public: false,
                name: 'Legacy',
                description: null,
                tags: [{ tag: 'avatar' }],
                coauthors: [{ userId: 'coauthor', username: 'friend', note: null }],
                items: [{ itemId: 42, category: null, unsupported: true }],
            }),
        )
        sqlite.exec(readMigration('20260830123639_setup-draft-v2-content'))
        const draftRow = qOne(
            sqlite,
            'SELECT revision, content FROM setup_drafts WHERE user_id = ?',
            'user-1',
        ) as { revision: number; content: string }
        expect(draftRow.revision).toBe(1)
        expect(setupDraftContentSchema.parse(JSON.parse(draftRow.content))).toEqual({
            public: false,
            name: 'Legacy',
            description: '',
            images: [],
            imageMetadata: {},
            points: [],
            tags: ['avatar'],
            coauthors: [{ userId: 'coauthor', username: 'friend', note: '' }],
            items: [
                { itemId: '42', category: 'other', note: '', unsupported: true, shapekeys: [] },
            ],
        })
        sqlite.exec(
            `INSERT INTO setup_draft_images (id, setup_draft_id, object_key) VALUES ('00000000-0000-4000-8000-000000000003', '${draftId}', 'setup/image.png'); DELETE FROM setup_drafts WHERE id = '${draftId}';`,
        )
        expect(qCount(sqlite, 'setup_draft_images')).toBe(0)
        fkOk(sqlite)
    })

    it('maps Better Auth OAuth accounts and completes email signup/signin without issuer', async () => {
        expect(authSchemaOptions.advanced.database.joins).toBe(true)
        const { sqlite, db: drizzleDb } = createTestDb()
        try {
            const database = drizzleAdapter(drizzleDb, {
                provider: 'sqlite',
                schema,
                usePlural: true,
            })
            const adapter = database(authSchemaOptions)
            seedSqliteUsers(sqlite, ['owner'])
            sqlite.exec(
                "INSERT INTO accounts (id, provider_account_id, provider_id, user_id, created_at, updated_at) VALUES ('twitter-account', 'shared-id', 'twitter', 'owner', 1, 2), ('github-account', 'shared-id', 'github', 'owner', 1, 2), ('other-account', 'other-id', 'twitter', 'owner', 1, 2);",
            )
            for (const providerId of ['twitter', 'github'])
                expect(
                    await adapter.findOne({
                        model: 'account',
                        where: [
                            { field: 'providerId', value: providerId },
                            { field: 'accountId', value: 'shared-id' },
                        ],
                    }),
                ).toMatchObject({
                    id: `${providerId}-account`,
                    accountId: 'shared-id',
                    providerId,
                    userId: 'owner',
                })
            const auth = betterAuth({
                ...authSchemaOptions,
                baseURL: 'https://avatio.test',
                secret: 'test-only-secret-for-auth-schema-regression',
                database,
                emailAndPassword: { enabled: true },
            })
            const credentials = { email: 'auth@example.com', password: 'test-password-12345' }
            const registered = await auth.api.signUpEmail({
                body: { ...credentials, name: 'Auth User', username: 'auth_user' },
            })
            const signedIn = await auth.api.signInEmail({ body: credentials, returnHeaders: true })
            expect(signedIn.response.user.id).toBe(registered.user.id)
            const cookie = signedIn.headers
                .getSetCookie()
                .map((c) => c.split(';')[0])
                .join('; ')
            expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user.id).toBe(
                registered.user.id,
            )
            expect(
                qOne(
                    sqlite,
                    'SELECT provider_id FROM accounts WHERE user_id = ?',
                    registered.user.id,
                ),
            ).toMatchObject({ provider_id: 'credential' })
            expect(qAll(sqlite, 'PRAGMA table_info(accounts)').map((r) => r.name)).not.toContain(
                'issuer',
            )
        } finally {
            sqlite.close()
        }
    })

    it('cleans setup/catalog integrity before adding unique index and image FK', () => {
        const sqlite = migrateUpTo('20261206224812_catalog-fts5')
        try {
            seedSqliteUsers(sqlite, ['owner'])
            sqlite.exec(`
                INSERT INTO catalog_items (id) VALUES ('item-1');
                INSERT INTO setups (id, user_id, name) VALUES ('setup-1', 'owner', 'Setup');
                INSERT INTO setup_entries (id, item_id, setup_id, position) VALUES
                    ('entry-b', 'item-1', 'setup-1', 1),
                    ('entry-a', 'item-1', 'setup-1', 0);
                INSERT INTO setup_images (stable_id, setup_id, object_key, width, height) VALUES
                    ('stable-1', 'setup-1', 'setup/owner/a.png', 100, 100);
                INSERT INTO setup_image_points (id, setup_id, image_id, setup_entry_id, x, y) VALUES
                    ('pt-keep', 'setup-1', 'stable-1', 'entry-a', 0.2, 0.3),
                    ('pt-orphan', 'setup-1', 'missing-stable', 'entry-a', 0.5, 0.5);
                INSERT INTO publishers (id) VALUES ('pub-1');
                INSERT INTO publisher_sources (id, publisher_id, provider_key, external_id, canonical_url, name) VALUES
                    ('ps-1', 'pub-1', 'github', 'Owner/Repo', 'https://github.com/Owner/Repo', 'Repo'),
                    ('ps-2', 'pub-1', 'github', 'Mixed/Col', 'https://github.com/Mixed/Col', 'Col1'),
                    ('ps-3', 'pub-1', 'github', 'mixed/col', 'https://github.com/mixed/col', 'Col2');
                INSERT INTO item_sources (id, item_id, provider_key, external_id, canonical_url, display_name) VALUES
                    ('is-1', 'item-1', 'github', 'Owner/Repo', 'https://github.com/Owner/Repo', 'Repo'),
                    ('is-2', 'item-1', 'github', 'Mixed/Col', 'https://github.com/Mixed/Col', 'Col1'),
                    ('is-3', 'item-1', 'github', 'mixed/col', 'https://github.com/mixed/col', 'Col2');
            `)
            applyMigration(sqlite, '20261213071624_cleanup-setup-integrity')
            applyMigration(sqlite, '20261213071647_security-and-integrity-hardening')

            expect(qAll(sqlite, 'SELECT id FROM setup_entries')).toEqual([{ id: 'entry-a' }])
            expect(qAll(sqlite, 'SELECT id FROM setup_image_points')).toEqual([{ id: 'pt-keep' }])
            expect(qAll(sqlite, 'SELECT id, external_id FROM item_sources ORDER BY id')).toEqual([
                { id: 'is-1', external_id: 'owner/repo' },
                { id: 'is-2', external_id: 'Mixed/Col' },
                { id: 'is-3', external_id: 'mixed/col' },
            ])
            expect(
                qAll(sqlite, 'SELECT id, external_id FROM publisher_sources ORDER BY id'),
            ).toEqual([
                { id: 'ps-1', external_id: 'owner/repo' },
                { id: 'ps-2', external_id: 'Mixed/Col' },
                { id: 'ps-3', external_id: 'mixed/col' },
            ])
            expect(qAll(sqlite, 'PRAGMA table_info(emails)').map((r) => r.name)).toEqual(
                expect.arrayContaining(['envelope_from', 'auth_results']),
            )
            expect(
                qAll(sqlite, 'PRAGMA table_info(publisher_source_verification_challenges)').map(
                    (r) => r.name,
                ),
            ).toContain('failed_attempts')
            expect(() =>
                sqlite
                    .prepare(
                        "INSERT INTO setup_entries (id, item_id, setup_id) VALUES ('dup', 'item-1', 'setup-1')",
                    )
                    .run(),
            ).toThrow()
            expect(() =>
                sqlite
                    .prepare(
                        "INSERT INTO setup_image_points (id, setup_id, image_id, setup_entry_id, x, y) VALUES ('bad', 'setup-1', 'missing', 'entry-a', 0.1, 0.1)",
                    )
                    .run(),
            ).toThrow()
            fkOk(sqlite)
        } finally {
            sqlite.close()
        }
    })

    it('enforces production D1 SQL size, interactive transaction, and undefined-bind limits in createTestD1', async () => {
        const { binding, sqlite } = createTestDb()
        try {
            expect(() => binding.prepare('BEGIN')).toThrow(/interactive SQL transactions/i)
            expect(() => binding.prepare('COMMIT')).toThrow(/interactive SQL transactions/i)
            expect(() => binding.prepare('SELECT ?').bind(undefined)).toThrow(/undefined/i)
            expect(() => binding.prepare(`SELECT '${'a'.repeat(100 * 1024)}'`)).toThrow(/100 KiB/i)
            await expect(binding.prepare('SELECT ?').bind(null).first()).resolves.not.toBeNull()
        } finally {
            sqlite.close()
        }
    })

    it('migrates legacy notifications, feedbacks, and reports cleanly via expand/backfill/contract', () => {
        const [expand, backfill, contract] = [
            '20261214133647_expand-feedback-and-notifications',
            '20261214133652_backfill-feedback-and-notifications',
            '20261214133710_contract-feedback-and-notifications',
        ]
        const sqlite = open(expand)
        seedSqliteUsers(sqlite, ['owner', 'reporter', 'reportee'])
        sqlite.exec(`
            INSERT INTO catalog_items (id) VALUES ('item-1');
            INSERT INTO setups (id, user_id, name) VALUES ('setup-1', 'owner', 'Setup One');
            INSERT INTO notifications (id, created_at, user_id, type, payload, banner, dedupe_key) VALUES
                ('n-key', 1000, 'owner', 'user_role_changed', '{"content":"admin"}', 0, 'admin:owner:role:admin:1'),
                ('n-null', 2000, 'owner', 'user_unbanned', '{}', 1, NULL);
            INSERT INTO feedbacks (id, created_at, fingerprint, comment, context_path, is_closed) VALUES
                (1, 1000, 'fp-1', 'open fb', '/about', 0),
                (2, 2000, 'fp-2', 'closed fb', '/setups', 1);
            INSERT INTO item_reports (id, created_at, reporter_id, catalog_item_id, name_error, comment, is_resolved) VALUES
                (10, 3000, 'reporter', 'item-1', 1, 'bad name', 1);
            INSERT INTO setup_reports (id, created_at, reporter_id, setup_id, spam, comment, is_resolved) VALUES
                (20, 4000, 'reporter', 'setup-1', 1, 'spam setup', 0);
            INSERT INTO user_reports (id, created_at, reporter_id, reportee_id, hate, comment, is_resolved) VALUES
                (30, 5000, 'reporter', 'reportee', 1, 'bad user', 1);
        `)
        applyMigration(sqlite, expand)
        applyMigration(sqlite, backfill)
        applyMigration(sqlite, contract)

        expect(
            qAll(
                sqlite,
                'SELECT id, idempotency_key, banner FROM notifications ORDER BY created_at',
            ),
        ).toEqual([
            {
                id: 'n-key',
                idempotency_key: 'admin:owner:role:admin:1',
                banner: 0,
            },
            {
                id: 'n-null',
                idempotency_key: 'legacy:n-null',
                banner: 1,
            },
        ])
        expect(
            qAll(
                sqlite,
                'SELECT id, typeof(id) AS id_type, state, revision, created_at, updated_at, comment FROM feedbacks ORDER BY created_at',
            ),
        ).toEqual([
            {
                id: '1',
                id_type: 'text',
                state: 'open',
                revision: 0,
                created_at: 1000,
                updated_at: 1000,
                comment: 'open fb',
            },
            {
                id: '2',
                id_type: 'text',
                state: 'closed',
                revision: 0,
                created_at: 2000,
                updated_at: 2000,
                comment: 'closed fb',
            },
        ])
        expect(
            qOne(
                sqlite,
                'SELECT id, typeof(id) AS id_type, state, revision, updated_at FROM item_reports',
            ),
        ).toEqual({ id: '10', id_type: 'text', state: 'resolved', revision: 0, updated_at: 3000 })
        expect(
            qOne(
                sqlite,
                'SELECT id, typeof(id) AS id_type, state, revision, updated_at FROM setup_reports',
            ),
        ).toEqual({ id: '20', id_type: 'text', state: 'open', revision: 0, updated_at: 4000 })
        expect(
            qOne(
                sqlite,
                'SELECT id, typeof(id) AS id_type, state, revision, updated_at FROM user_reports',
            ),
        ).toEqual({ id: '30', id_type: 'text', state: 'resolved', revision: 0, updated_at: 5000 })
        fkOk(sqlite)
    })

    it('matches Better Auth expected schema for core, notification, and feedback models', () => {
        const actual = Object.entries(schema).flatMap(([name, table]) => {
            if (!is(table, Table)) return []
            const columns = Object.entries(getTableColumns(table)).map(([key, column]) => ({
                name: key,
                nullable: !column.notNull,
                hasDefault:
                    column.hasDefault ||
                    column.generated !== undefined ||
                    column.generatedIdentity !== undefined,
            }))
            return [{ name, columns }]
        })
        expect(
            diffSchema(getExpectedSchema(authSchemaOptions, { usePlural: true }), actual),
        ).toEqual([])
    })

    it('creates integration_sync_states with monotonic atomic revision upserts', () => {
        const sqlite = open()
        expect(
            qOne(
                sqlite,
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'integration_sync_states'",
            ),
        ).toEqual({ name: 'integration_sync_states' })
        const upsert = sqlite.prepare(
            "INSERT INTO integration_sync_states (key, revision, updated_at) VALUES ('liria_discord_admins', 1, 100) ON CONFLICT(key) DO UPDATE SET revision = integration_sync_states.revision + 1, updated_at = 200 RETURNING revision",
        )
        expect(upsert.get()).toEqual({ revision: 1 })
        expect(upsert.get()).toEqual({ revision: 2 })
    })
})
