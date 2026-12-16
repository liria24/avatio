import { createError, type H3Event } from 'nitro/h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { executeAppBatch, type AppDatabase } from '../../../server/utils/database'
import {
    claimIdempotencyRequest,
    completeIdempotencyRequest,
    releaseIdempotencyRequest,
} from '../../../server/utils/idempotency'
import sanitizeObject from '../../../server/utils/sanitizeObject'
import { createTestDb, qAll, qOne } from '../../helpers/d1'

let ctx: ReturnType<typeof createTestDb>
const translate = vi.fn()

beforeEach(() => {
    ctx = createTestDb()
    ctx.sqlite
        .prepare(
            "INSERT INTO users (id, name, username, display_username, email) VALUES ('admin', 'Admin', 'admin', 'admin', 'admin@example.com')",
        )
        .run()
    translate.mockReset()
    for (const [k, v] of Object.entries({
        createError,
        logger: () => ({ error: vi.fn() }),
        promiseEventHandler: (h: unknown) => h,
        requireUserSession: async () => ({ user: { id: 'admin' } }),
        validateBody: async () => ({ slug: 'release', title: '更新', markdown: '**内容**' }),
        getHeader: () => '4ecb4ccc-216c-4a66-b538-0a83f55fb9cc',
        useAiCapabilities: () => ({ changelogTranslator: { translate } }),
        claimIdempotencyRequest,
        completeIdempotencyRequest,
        releaseIdempotencyRequest,
        executeAppBatch,
        sanitizeObject,
        invalidateCacheResources: vi.fn(),
        EDGE_CACHE_TAGS: { changelogs: 'changelogs' },
    }))
        vi.stubGlobal(k, v)
})
afterEach(() => {
    ctx.sqlite.close()
    vi.unstubAllGlobals()
    vi.resetModules()
})

const createChangelog = async () =>
    (
        (await import('../../../layers/admin/server/api/admin/changelogs/index.post'))
            .default as unknown as (c: { db: AppDatabase; event: H3Event }) => Promise<unknown>
    )({ db: ctx.db, event: {} as H3Event })

describe('changelog translation persistence', () => {
    it('sanitizes semantic translation output at the POST storage boundary and rolls back on failure', async () => {
        translate.mockResolvedValueOnce({
            title: '<script>alert(1)</script>Safe title',
            content: '**Safe**<script>alert(1)</script>',
        })
        await expect(createChangelog()).resolves.toEqual({ slug: 'release' })
        expect(translate).toHaveBeenCalledWith({
            title: '更新',
            content: '**内容**',
            sourceLocale: 'Japanese',
            targetLocale: 'English',
        })
        expect(
            qAll(
                ctx.sqlite,
                'SELECT changelog_slug, locale, title, markdown, ai_generated FROM changelog_i18ns',
            ),
        ).toEqual([
            {
                changelog_slug: 'release',
                locale: 'en',
                title: 'Safe title',
                markdown: '**Safe**',
                ai_generated: 1,
            },
        ])
        expect(qOne(ctx.sqlite, 'SELECT status FROM idempotency_requests')).toEqual({
            status: 'completed',
        })
        expect(
            qAll(ctx.sqlite, 'SELECT user_id, action, target_type, target_id FROM audit_logs'),
        ).toEqual([
            {
                user_id: 'admin',
                action: 'changelog_create',
                target_type: 'changelog',
                target_id: 'release',
            },
        ])
    })

    it('leaves no changelog rows when translation fails', async () => {
        translate.mockRejectedValueOnce(new Error('Invalid translation output'))
        await expect(createChangelog()).rejects.toMatchObject({ statusCode: 500 })
        expect(qAll(ctx.sqlite, 'SELECT * FROM changelogs')).toEqual([])
        expect(qAll(ctx.sqlite, 'SELECT * FROM changelog_i18ns')).toEqual([])
    })
})
