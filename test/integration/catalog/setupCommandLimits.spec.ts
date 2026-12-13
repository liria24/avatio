import { createError, type H3Event } from 'nitro/h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { setupEntries, setupEntryShapekeys, setupImagePoints } from '../../../database/schema'
import { executeAppBatch } from '../../../server/utils/database'
import { completeIdempotencyRequest } from '../../../server/utils/idempotency'
import { createSetup, updateSetup } from '../../../server/utils/setups/commands'
import { resolveSetupImageData } from '../../../server/utils/setups/images'
import { setupsInsertSchema, setupsUpdateSchema } from '../../../shared/types/database'
import { createTestDb, qAll, qCount, qOne, seedSqliteUsers } from '../../helpers/d1'

let testDb: ReturnType<typeof createTestDb>
const claim = {
    id: 'request',
    key: 'key',
    resourceId: 'setup',
    replay: false,
    response: null,
    statusCode: null,
}
const batch = vi.fn(executeAppBatch)

beforeEach(() => {
    testDb = createTestDb()
    batch.mockClear()
    for (const [k, v] of Object.entries({
        executeAppBatch: batch,
        completeIdempotencyRequest,
        resolveSetupImageData,
        createError,
        invalidateCacheResources: vi.fn(),
        EDGE_CACHE_TAGS: {},
        querySetupProjection: async () => ({ setup: {} }),
    }))
        vi.stubGlobal(k, v)
    seedSqliteUsers(testDb.sqlite, ['user'], 'example.test')
    testDb.sqlite.exec(
        "INSERT INTO idempotency_requests (id, scope, route, key, request_hash, lease_expires_at, expires_at) VALUES ('request', 'user', '/api/setups', 'key', 'hash', 1, 2);",
    )
    const ins = testDb.sqlite.prepare('INSERT INTO catalog_items (id) VALUES (?)')
    for (let i = 0; i < 32; i++) ins.run(`catalog-${i}`)
})
afterEach(() => {
    vi.unstubAllGlobals()
    testDb.sqlite.close()
})

const ctx = () => ({ db: testDb.db, user: { id: 'user' }, event: {} as H3Event })
const input = (entries: number, shapes: number, points: number, prefix = 'entry') =>
    setupsInsertSchema.parse({
        name: 'Setup',
        public: true,
        items: Array.from({ length: entries }, (_, i) => ({
            id: `${prefix}-${i}`,
            itemId: `catalog-${i}`,
            note: 'Note',
            shapekeys: Array.from({ length: shapes }, (_, s) => ({
                name: `Shape ${s}`,
                value: 0.5,
            })),
        })),
        images: ['setup/user/image.png'],
        imageMetadata: {
            'setup/user/image.png': {
                id: 'image',
                objectKey: 'setup/user/image.png',
                width: 640,
                height: 480,
            },
        },
        points: Array.from({ length: points }, (_, i) => ({
            id: `point-${i}`,
            entryId: `${prefix}-${i % entries}`,
            imageId: 'image',
            x: 0.5,
            y: 0.5,
        })),
    })
const counts = () => [
    qCount(testDb.sqlite, 'setup_entries'),
    qCount(testDb.sqlite, 'setup_entry_shapekeys'),
    qCount(testDb.sqlite, 'setup_image_points'),
]

describe('Setup commands within D1 bind limits', () => {
    it('reproduces the pinned Drizzle bind counts at the first failing INSERT sizes', () => {
        const { db } = ctx()
        const v = input(15, 34, 17)
        expect([
            db
                .insert(setupEntries)
                .values(
                    v.items.map((item, position) => ({
                        id: item.id!,
                        setupId: 'setup',
                        itemId: item.itemId,
                        position,
                        categoryOverride: 'other' as const,
                        note: item.note,
                        unsupported: false,
                    })),
                )
                .toSQL().params.length,
            db
                .insert(setupEntryShapekeys)
                .values(v.items[0]!.shapekeys!.map((s) => ({ ...s, setupEntryId: 'entry-0' })))
                .toSQL().params.length,
            db
                .insert(setupImagePoints)
                .values(
                    v.points.map(({ entryId, ...p }) => ({
                        ...p,
                        setupId: 'setup',
                        setupEntryId: entryId,
                    })),
                )
                .toSQL().params.length,
        ]).toEqual([105, 102, 102])
        expect(() => testDb.binding.prepare('SELECT 1').bind(...Array(101).fill(1))).toThrow(
            '100 bound parameters',
        )
    })

    it.each([
        [15, 0, 0],
        [1, 34, 0],
        [1, 0, 17],
        [32, 64, 128],
    ])(
        'creates and updates %i entries / %i shapes each / %i points atomically',
        async (entries, shapes, points) => {
            const c = ctx()
            await createSetup(c, input(entries, shapes, points), 'setup', claim)
            expect(batch).toHaveBeenCalledTimes(1)
            expect(counts()).toEqual([entries, entries * shapes, points])
            await updateSetup(
                c,
                'setup',
                setupsUpdateSchema.parse(input(entries, shapes, points, 'replacement')),
            )
            expect(batch).toHaveBeenCalledTimes(2)
            expect(counts()).toEqual([entries, entries * shapes, points])
            await updateSetup(
                c,
                'setup',
                setupsUpdateSchema.parse(input(entries, shapes, 0, 'replacement')),
            )
            expect([
                qCount(testDb.sqlite, 'setup_image_points'),
                qAll(testDb.sqlite, 'PRAGMA foreign_key_check'),
            ]).toEqual([0, []])
        },
    )

    it.each([99, 100, 101, 128])(
        'handles %i point IDs without oversized IN/NOT IN',
        async (points) => {
            const c = ctx()
            await createSetup(c, input(1, 0, 128), 'setup', claim)
            const update = input(1, 0, points)
            await updateSetup(c, 'setup', update)
            expect(qCount(testDb.sqlite, 'setup_image_points')).toBe(points)
            update.points = update.points.map((p, i) => ({
                ...p,
                id: i % 2 ? p.id : `new-${i}`,
                x: 0.25,
            }))
            await updateSetup(c, 'setup', update)
            expect(qAll(testDb.sqlite, 'SELECT id, x FROM setup_image_points ORDER BY id')).toEqual(
                update.points
                    .map(({ id, x }) => ({ id, x }))
                    .sort((a, b) => a.id.localeCompare(b.id)),
            )
        },
    )

    it('rejects foreign point IDs, rolls back failed batches, and clears orphaned points on image removal', async () => {
        const c = ctx()
        await expect(
            createSetup(
                c,
                { ...input(32, 64, 128), coauthors: [{ userId: 'missing-user' }] },
                'setup',
                claim,
            ),
        ).rejects.toThrow()
        for (const t of [
            'setups',
            'setup_entries',
            'setup_entry_shapekeys',
            'setup_images',
            'setup_image_points',
        ])
            expect(qCount(testDb.sqlite, t)).toBe(0)
        expect(qOne(testDb.sqlite, 'SELECT status FROM idempotency_requests')).toMatchObject({
            status: 'pending',
        })

        await createSetup(c, input(32, 64, 128), 'setup', claim)
        const snapshot = qAll(testDb.sqlite, 'SELECT * FROM setup_image_points ORDER BY id')
        await expect(
            updateSetup(c, 'setup', {
                ...input(32, 64, 100, 'replacement'),
                name: 'Changed',
                coauthors: [{ userId: 'missing-user' }],
            }),
        ).rejects.toThrow()
        expect(qOne(testDb.sqlite, 'SELECT name FROM setups')).toMatchObject({ name: 'Setup' })
        expect([
            qCount(testDb.sqlite, 'setup_entries'),
            qCount(testDb.sqlite, 'setup_entry_shapekeys'),
        ]).toEqual([32, 2048])
        expect(qAll(testDb.sqlite, 'SELECT * FROM setup_image_points ORDER BY id')).toEqual(
            snapshot,
        )

        testDb.sqlite.exec(
            "DELETE FROM setup_image_points WHERE id = 'point-127'; INSERT INTO setups (id, user_id, name) VALUES ('foreign', 'user', 'Foreign'); INSERT INTO setup_entries (id, item_id, setup_id) VALUES ('foreign-entry', 'catalog-0', 'foreign'); INSERT INTO setup_images (stable_id, setup_id, object_key, width, height) VALUES ('foreign-image', 'foreign', 'setup/user/foreign.jpg', 640, 480); INSERT INTO setup_image_points VALUES ('point-127', 'foreign', 'foreign-image', 'foreign-entry', 0.5, 0.5);",
        )
        const callsBefore = batch.mock.calls.length
        await expect(updateSetup(c, 'setup', input(1, 0, 128))).rejects.toMatchObject({
            statusCode: 400,
        })
        expect(batch).toHaveBeenCalledTimes(callsBefore)

        testDb.sqlite.exec(
            "DELETE FROM setups; UPDATE idempotency_requests SET status = 'pending', resource_id = NULL, response = NULL, status_code = NULL",
        )
        const readShapes = () =>
            qAll(testDb.sqlite, 'SELECT name, value FROM setup_entry_shapekeys ORDER BY id')
        await createSetup(
            c,
            {
                public: true,
                name: 'New',
                points: [],
                items: [
                    {
                        itemId: 'catalog-0',
                        unsupported: false,
                        shapekeys: [{ name: 'New', value: 0.75 }],
                    },
                ],
            },
            'newsetup',
            { ...claim, resourceId: 'newsetup' },
        )
        expect(readShapes()).toEqual([{ name: 'New', value: 0.75 }])
        await updateSetup(c, 'newsetup', {
            items: [
                {
                    itemId: 'catalog-0',
                    unsupported: false,
                    shapekeys: [{ name: 'Updated', value: 0.5 }],
                },
            ],
        })
        expect([readShapes(), qAll(testDb.sqlite, 'SELECT item_id FROM setup_entries')]).toEqual([
            [{ name: 'Updated', value: 0.5 }],
            [{ item_id: 'catalog-0' }],
        ])
        const entry = qOne(
            testDb.sqlite,
            'SELECT id FROM setup_entries WHERE setup_id = ?',
            'newsetup',
        ) as { id: string }
        testDb.sqlite
            .prepare(
                'INSERT INTO setup_images (stable_id, setup_id, object_key, width, height) VALUES (?, ?, ?, ?, ?)',
            )
            .run('image', 'newsetup', 'setup/user/image.jpg', 640, 480)
        testDb.sqlite
            .prepare(
                'INSERT INTO setup_image_points (id, setup_id, image_id, setup_entry_id, x, y) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .run('point', 'newsetup', 'image', entry.id, 0.5, 0.5)
        await updateSetup(c, 'newsetup', {
            images: [],
            items: [{ id: entry.id, itemId: 'catalog-0', unsupported: false }],
        })
        expect([
            qAll(testDb.sqlite, 'SELECT id FROM setup_image_points'),
            qAll(testDb.sqlite, 'PRAGMA foreign_key_check'),
        ]).toEqual([[], []])
    })
})
