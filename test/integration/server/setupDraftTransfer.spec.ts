import { createDefaultSetupComposeForm, type SetupDraftContent } from '@avatio/core/setups'
import { createError, type H3Event } from 'nitro/h3'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { ZodType } from 'zod'

import { executeAppBatch, type AppDatabase } from '../../../server/utils/database'
import { createTestDb, qAll, qOne, seedSqliteUsers } from '../../helpers/d1'

const [draftId, sourceUserId, targetUserId] = [
    '00000000-0000-4000-8000-000000000001',
    'source-user',
    'target-user',
]
const sourceKey = 'setup/source-user/image.jpg'
const sourceUrl = `https://files.example.com/${sourceKey}`
const validBody = { targetSessionToken: 'target-token', expectedRevision: 1 }
let requestBody = validBody

const content = {
    ...createDefaultSetupComposeForm(),
    name: 'Transferred draft',
    images: [sourceUrl],
    imageMetadata: {
        [sourceUrl]: {
            id: 'image-id',
            objectKey: sourceKey,
            contentType: 'image/jpeg',
            width: 640,
            height: 480,
        },
    },
    items: [
        {
            id: 'entry-1',
            itemId: 'item-1',
            category: 'avatar' as const,
            note: '',
            unsupported: false,
            shapekeys: [],
        },
        {
            id: 'entry-2',
            itemId: 'item-2',
            category: 'accessory' as const,
            note: '',
            unsupported: false,
            shapekeys: [],
        },
    ],
}

describe('setup draft transfer', () => {
    const [appendResponseHeader, setActiveSession, copy] = [vi.fn(), vi.fn(), vi.fn()]
    const url = vi.fn(async (key: string) => `https://files.example.com/${key}`)
    let openDb: ReturnType<typeof createTestDb> | undefined
    const expectNoSideEffects = (checkAuth = false) => {
        if (checkAuth) expect(setActiveSession).not.toHaveBeenCalled()
        expect(copy).not.toHaveBeenCalled()
        expect(appendResponseHeader).not.toHaveBeenCalled()
    }

    afterEach(() => {
        openDb?.sqlite.close()
        openDb = undefined
        requestBody = validBody
        vi.resetModules()
        vi.unstubAllGlobals()
    })

    const setup = async () => {
        const { sqlite, db } = (openDb = createTestDb())
        seedSqliteUsers(sqlite, [sourceUserId, targetUserId])
        sqlite
            .prepare(
                'INSERT INTO setup_drafts (id, user_id, revision, content) VALUES (?, ?, 1, ?)',
            )
            .run(draftId, sourceUserId, JSON.stringify(content))
        sqlite
            .prepare(
                'INSERT INTO setup_draft_images (id, setup_draft_id, object_key) VALUES (?, ?, ?)',
            )
            .run('draft-image', draftId, sourceKey)

        appendResponseHeader.mockReset()
        setActiveSession.mockReset().mockResolvedValue({
            headers: new Headers({ 'set-cookie': 'better-auth.session_token=target' }),
            response: { user: { id: targetUserId, banned: false }, session: {} },
        })
        copy.mockReset().mockResolvedValue(undefined)
        url.mockClear()

        for (const [k, v] of Object.entries({
            authedSessionEventHandler: (h: unknown) => h,
            validateParams: async (s: ZodType) => s.parse({ id: draftId }),
            validateBody: async (s: ZodType) => s.parse(requestBody),
            enforceRateLimit: vi.fn(),
            serverAuth: () => ({ api: { setActiveSession } }),
            useServerFiles: () => ({ copy, url }),
            isUserSetupImageKey: (key: string, userId: string) =>
                key.startsWith(`setup/${userId}/`),
            executeAppBatch,
            appendResponseHeader,
            createError,
        }))
            vi.stubGlobal(k, v)

        const route = (await import('../../../server/api/setup-drafts/[id]/transfer.post'))
            .default as unknown as (arg: {
            event: H3Event
            session: { user: { id: string } }
            db: AppDatabase
        }) => Promise<{ id: string; revision: number }>
        const event = { headers: new Headers({ cookie: 'signed-device-sessions' }) } as H3Event
        const call = (userId = sourceUserId, ev = event) =>
            route({ event: ev, db, session: { user: { id: userId } } })
        const readDraft = () =>
            qOne(
                sqlite,
                'SELECT user_id, revision, content FROM setup_drafts WHERE id = ?',
                draftId,
            ) as { user_id: string; revision: number; content: string }
        return { sqlite, call, event, readDraft }
    }

    it('moves an owned draft and its image before activating the target account', async () => {
        const { sqlite, call, event, readDraft } = await setup()
        await expect(call()).resolves.toEqual({ id: draftId, revision: 2 })
        const draft = readDraft()
        const moved = JSON.parse(draft.content) as SetupDraftContent
        const movedKey = moved.imageMetadata?.[moved.images[0]!]!.objectKey
        expect(draft).toMatchObject({ user_id: targetUserId, revision: 2 })
        expect(movedKey).toMatch(/^setup\/target-user\/.+\.jpg$/)
        expect(moved.items).toEqual(content.items)
        expect(copy).toHaveBeenCalledWith(sourceKey, movedKey)
        expect(
            qAll(
                sqlite,
                'SELECT object_key FROM setup_draft_images WHERE setup_draft_id = ?',
                draftId,
            ),
        ).toEqual([{ object_key: movedKey }])
        expect(appendResponseHeader).toHaveBeenCalledWith(
            event,
            'set-cookie',
            'better-auth.session_token=target',
        )
    })

    it('rejects non-owners, deleted drafts, and unsigned target cookies', async () => {
        const { sqlite, call, readDraft } = await setup()
        await expect(call('attacker')).rejects.toMatchObject({ statusCode: 404 })
        expectNoSideEffects(true)
        expect(readDraft()).toMatchObject({ user_id: sourceUserId, revision: 1 })

        setActiveSession.mockImplementationOnce(({ headers }: { headers: Headers }) =>
            headers.get('cookie') ? undefined : Promise.reject(createError({ statusCode: 401 })),
        )
        const emptyEvent = { headers: new Headers() } as H3Event
        await expect(call(sourceUserId, emptyEvent)).rejects.toMatchObject({ statusCode: 401 })
        expect(setActiveSession).toHaveBeenCalledWith({
            headers: emptyEvent.headers,
            body: { sessionToken: 'target-token' },
            returnHeaders: true,
        })
        expectNoSideEffects()

        setActiveSession.mockClear()
        sqlite.prepare('DELETE FROM setup_drafts WHERE id = ?').run(draftId)
        await expect(call()).rejects.toMatchObject({ statusCode: 404 })
        expect(setActiveSession).not.toHaveBeenCalled()
    })

    it.each([
        ['the same account', { id: sourceUserId, banned: false }, 400],
        ['a banned account', { id: targetUserId, banned: true }, 403],
    ])('rejects %s without changing the draft or cookies', async (_, user, statusCode) => {
        const { call, readDraft } = await setup()
        setActiveSession.mockResolvedValue({
            headers: new Headers({ 'set-cookie': 'better-auth.session_token=target' }),
            response: { user, session: {} },
        })
        await expect(call()).rejects.toMatchObject({ statusCode })
        expect(readDraft()).toMatchObject({ user_id: sourceUserId, revision: 1 })
        expectNoSideEffects()
    })

    it.each([
        [
            'stale revision',
            409,
            () => {
                requestBody = { ...validBody, expectedRevision: 2 }
            },
            false,
        ],
        [
            'existing setup draft',
            400,
            (s: ReturnType<typeof createTestDb>['sqlite']) => {
                s.prepare('INSERT INTO setups (id, user_id, name) VALUES (?, ?, ?)').run(
                    'existing-setup',
                    sourceUserId,
                    'Existing',
                )
                s.prepare('UPDATE setup_drafts SET setup_id = ? WHERE id = ?').run(
                    'existing-setup',
                    draftId,
                )
            },
            false,
        ],
        [
            'target at draft limit',
            400,
            (s: ReturnType<typeof createTestDb>['sqlite']) => {
                const ins = s.prepare(
                    'INSERT INTO setup_drafts (id, user_id, revision, content) VALUES (?, ?, 1, ?)',
                )
                for (let i = 0; i < 32; i++)
                    ins.run(crypto.randomUUID(), targetUserId, JSON.stringify(content))
            },
            true,
        ],
    ])(
        'rejects %s without copying or mutating cookies',
        async (_, statusCode, prepare, allowsAuth) => {
            const { sqlite, call } = await setup()
            prepare(sqlite)
            await expect(call()).rejects.toMatchObject({ statusCode })
            expectNoSideEffects(!allowsAuth)
        },
    )

    it.each([
        [
            'target auth failure',
            () => setActiveSession.mockRejectedValue(new Error('Invalid target session')),
            'Invalid target session',
            1,
        ],
        [
            'image copy failure',
            () => copy.mockRejectedValue(new Error('copy failed')),
            'copy failed',
            1,
        ],
        [
            'CAS race',
            (s: ReturnType<typeof createTestDb>['sqlite']) =>
                copy.mockImplementation(async () => {
                    s.prepare('UPDATE setup_drafts SET revision = 2 WHERE id = ?').run(draftId)
                }),
            409,
            2,
        ],
    ])('retains source owner and session on %s', async (_, mutate, expected, expectedRevision) => {
        const { sqlite, call, readDraft } = await setup()
        mutate(sqlite)
        const rejected = expect(call()).rejects
        if (typeof expected === 'number') await rejected.toMatchObject({ statusCode: expected })
        else await rejected.toThrow(expected)
        expect(readDraft()).toMatchObject({ user_id: sourceUserId, revision: expectedRevision })
        expect(appendResponseHeader).not.toHaveBeenCalled()
    })
})
