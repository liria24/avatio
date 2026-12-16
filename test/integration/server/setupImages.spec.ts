import { drizzle } from 'drizzle-orm/node-sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { relations } from '../../../database/relations'
import { setupImages, setups } from '../../../database/schema'
import { resolveSetupImageData } from '../../../server/utils/setups/images'
import { createTestDb, seedSqliteUsers } from '../../helpers/d1'

const databases: ReturnType<typeof createTestDb>[] = []
beforeEach(() =>
    vi.stubGlobal('serverError', {
        badRequest: (body?: unknown) => Object.assign(new Error('Bad Request'), { body }),
    }),
)
afterEach(() => {
    for (const d of databases.splice(0)) d.sqlite.close()
    vi.unstubAllGlobals()
})

const createDb = (...rows: Partial<typeof setupImages.$inferInsert>[]) => {
    const database = createTestDb()
    databases.push(database)
    seedSqliteUsers(database.sqlite, ['user-1', 'user-2'], 'example.test')
    const sqliteDb = drizzle({ client: database.sqlite, relations })
    for (const id of ['setup-1', 'another-setup'])
        sqliteDb.insert(setups).values({ id, name: id, userId: 'user-1' }).run()
    for (const image of rows)
        sqliteDb
            .insert(setupImages)
            .values({
                setupId: 'setup-1',
                objectKey: `setup/user-1/${image.stableId}.jpg`,
                width: 320,
                height: 240,
                ...image,
                stableId: image.stableId!,
            })
            .run()
    return database.db
}

const imgPayload = (
    url: string,
    meta: SetupImageMetadata,
    extra: Partial<Parameters<typeof resolveSetupImageData>[1]> = {},
) => ({
    userId: 'user-1',
    ...extra,
    images: [url],
    imageMetadata: { [url]: meta },
})

describe('resolveSetupImageData', () => {
    it('accepts owned new images and reuses existing setup image metadata', async () => {
        const fresh = await resolveSetupImageData(
            createDb(),
            imgPayload('https://files.example.com/setup/user-1/image.jpg', {
                objectKey: 'setup/user-1/image.jpg',
                width: 640,
                height: 480,
            }),
        )
        expect(fresh).toEqual([
            expect.objectContaining({
                id: undefined,
                stableId: expect.any(String),
                position: 0,
                objectKey: 'setup/user-1/image.jpg',
                width: 640,
                height: 480,
                themeColors: null,
                contentType: null,
                size: null,
                etag: null,
            }),
        ])

        const existing = {
            id: 7,
            stableId: 'stable-image',
            objectKey: 'legacy/custom-key.jpg',
            width: 320,
            height: 240,
            themeColors: ['#ffffff'],
            contentType: 'image/jpeg',
            size: 1024,
            etag: 'etag',
        }
        const reused = await resolveSetupImageData(
            createDb(existing),
            imgPayload(
                'https://files.example.com/legacy/custom-key.jpg',
                { objectKey: 'legacy/custom-key.jpg', width: 999, height: 999 },
                { setupId: 'setup-1' },
            ),
        )
        expect(reused).toEqual([{ ...existing, position: 0 }])
    })

    const meta = { objectKey: 'setup/user-1/image.jpg', id: 'image-id', width: 640, height: 480 }
    it.each([
        [
            'legacy key from another setup',
            [
                {
                    stableId: 'foreign-image',
                    setupId: 'another-setup',
                    objectKey: 'legacy/foreign.jpg',
                },
            ],
            imgPayload(
                'https://files.example.test/legacy/foreign.jpg',
                { id: 'foreign-image', objectKey: 'legacy/foreign.jpg', width: 320, height: 240 },
                { setupId: 'setup-1' },
            ),
        ],
        [
            'image owned by another user',
            [],
            imgPayload('https://files.example.com/setup/user-2/image.jpg', {
                objectKey: 'setup/user-2/image.jpg',
                width: 640,
                height: 480,
            }),
        ],
        [
            'duplicate object keys',
            [],
            {
                userId: 'user-1',
                images: ['first', 'second'],
                imageMetadata: { first: meta, second: meta },
            },
        ],
        [
            'duplicate stable IDs',
            [],
            {
                userId: 'user-1',
                images: ['first', 'second'],
                imageMetadata: {
                    first: meta,
                    second: { ...meta, objectKey: 'setup/user-1/second.jpg' },
                },
            },
        ],
        [
            'stable ID claimed by another setup',
            [{ stableId: 'claimed-image', setupId: 'another-setup' }],
            imgPayload('image', {
                id: 'claimed-image',
                objectKey: 'setup/user-1/image.jpg',
                width: 640,
                height: 480,
            }),
        ],
    ])('rejects %s', async (_, existingRows, payload) => {
        await expect(resolveSetupImageData(createDb(...existingRows), payload)).rejects.toThrow(
            'Bad Request',
        )
    })
})
