import { createInsight } from 'insight-ts'
import { describe, expect, it, vi } from 'vite-plus/test'

import { applicationInsightProvider } from '../../server/utils/insightProviders'
import { createTestDb } from '../helpers/d1'

describe('application insight series', () => {
    it('queries D1 application metrics through the alpha.1 canonical API and row-major results', async () => {
        const { sqlite, db } = createTestDb()
        vi.stubGlobal('useDB', () => db)
        try {
            sqlite.exec(`
                INSERT INTO users (id, name, username, display_username, email, created_at)
                VALUES ('before', 'Before', 'before', 'Before', 'before@example.com', 1), ('during', 'During', 'during', 'During', 'during@example.com', 1785628800000);
                INSERT INTO setups (id, user_id, name, created_at, hid_at) VALUES ('active-setup', 'before', 'Active', 1, NULL), ('hidden-setup', 'before', 'Hidden', 1, 2);
            `)
            const app = await createInsight({ providers: [applicationInsightProvider] }).metrics({
                metrics: ['totalUsers', 'activeSetups'],
                time: {
                    from: '2026-08-01T00:00:00.000Z',
                    to: '2026-08-03T00:00:00.000Z',
                    grain: 'day',
                },
            })
            expect(app.aggregate).toEqual({ totalUsers: 2, activeSetups: 1 })
            expect(app.rows?.at(-1)?.values).toEqual(app.aggregate)
            expect(app.meta.temporal?.bucketTimezone).toBe('UTC')
        } finally {
            vi.unstubAllGlobals()
            sqlite.close()
        }
    })
})
