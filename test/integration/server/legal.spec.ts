import type { LegalDocumentMetadata } from '@avatio/core/legal'
import { createError } from 'nitro/h3'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { executeAppBatch } from '../../../server/utils/database'
import {
    acceptLegalDocuments,
    getCurrentLegalDocuments,
    getLegalStatus,
} from '../../../server/utils/legal'
import { createTestDb, qAll, qCount, seedSqliteUsers } from '../../helpers/d1'

vi.hoisted(() => vi.stubGlobal('logger', () => ({ error: vi.fn() })))

const current: LegalDocumentMetadata[] = (['terms', 'privacy-policy'] as const).map((document) => ({
    document,
    version: '2026-01-01',
    effectiveDate: '2026-01-01',
    sourceRevision: `sha256:${document}`,
    sourceCommit: 'server-commit',
    locale: 'ja',
}))
afterEach(() => vi.unstubAllGlobals())

describe('independent legal acceptance', () => {
    it('persists server identities once, rejects stale submissions, and never fabricates legacy records', async () => {
        const { sqlite, db } = createTestDb()
        vi.stubGlobal('executeAppBatch', executeAppBatch)
        vi.stubGlobal('createError', createError)
        try {
            seedSqliteUsers(sqlite, ['user'])
            sqlite
                .prepare(
                    "INSERT INTO users (id, name, username, display_username, email, last_agreed_to_terms) VALUES ('new-user', 'new-user', 'new-user', 'new-user', 'new@example.test', NULL)",
                )
                .run()
            expect((await getLegalStatus(db, 'new-user', current)).needsAgreement).toBe(true)
            expect((await getLegalStatus(db, 'user', current)).needsAgreement).toBe(false)
            expect(qCount(sqlite, 'legal_acceptances')).toBe(0)
            await expect(
                acceptLegalDocuments(db, 'user', current, [
                    { document: 'terms', version: 'forged', sourceRevision: 'forged' },
                ]),
            ).rejects.toMatchObject({ statusCode: 409 })
            await acceptLegalDocuments(db, 'user', current, [current[0]!])
            const corrected = { ...current[0]!, sourceRevision: 'corrected' }
            await acceptLegalDocuments(db, 'user', [corrected, current[1]!], [corrected])
            expect(
                qAll(
                    sqlite,
                    'SELECT document, version, source_revision, source_commit, source_locale FROM legal_acceptances',
                ),
            ).toEqual([
                {
                    document: 'terms',
                    version: '2026-01-01',
                    source_revision: 'sha256:terms',
                    source_commit: 'server-commit',
                    source_locale: 'ja',
                },
            ])
            expect((await getLegalStatus(db, 'user', current)).documents[1]?.legacyAccepted).toBe(
                true,
            )
        } finally {
            sqlite.close()
        }
    })

    it('returns unavailable when content source fails', async () => {
        vi.stubGlobal('getContentService', async () => Promise.reject(new Error('offline')))
        vi.stubGlobal('createError', createError)
        await expect(getCurrentLegalDocuments({} as never, 'ja')).rejects.toMatchObject({
            statusCode: 503,
        })
    })
})
