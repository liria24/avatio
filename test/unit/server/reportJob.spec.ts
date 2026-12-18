import { describe, expect, it } from 'vite-plus/test'

import { buildReportNotifications } from '../../../layers/admin/server/utils/jobs/report'

describe('buildReportNotifications', () => {
    const now = new Date('2026-12-18T12:00:00.000Z')
    const yesterday = new Date('2026-12-17T12:00:00.000Z')
    const baseFields = [{ name: 'Feedback', value: 'Submitted feedback: **3**', inline: false }]

    it('builds summary notification without feedback items and warns on fetch errors', () => {
        const notifications = buildReportNotifications({
            stage: 'production',
            siteUrl: 'https://avatio.me',
            now,
            yesterday,
            fields: baseFields,
            feedbacksData: [],
            hasFetchError: true,
        })
        expect(notifications).toHaveLength(1)
        expect(notifications[0]).toMatchObject({
            topic: 'report',
            severity: 'warning',
            title: 'Avatio Daily Report [production]',
            url: 'https://avatio.me/admin/feedbacks',
            timestamp: now.toISOString(),
        })
        expect(notifications[0]?.body).toBeUndefined()
        expect(notifications[0]?.fields).toEqual([
            ...baseFields,
            { name: 'Period', value: expect.any(String), inline: false },
        ])
    })

    it('splits long feedback lists across up to 5 notifications within 3500-rune chunks', () => {
        const items = Array.from({ length: 60 }, (_, index) => ({
            fingerprint: `fp-${index}`,
            comment: 'あ'.repeat(420),
        }))
        const notifications = buildReportNotifications({
            stage: 'production',
            siteUrl: 'https://avatio.me',
            now,
            yesterday,
            fields: baseFields,
            feedbacksData: items,
            hasFetchError: false,
        })
        expect(notifications).toHaveLength(5)
        expect(notifications[0]?.title).toBe('Avatio Daily Report [production] (1/5)')
        expect(notifications[0]?.severity).toBe('info')
        expect(notifications[0]?.fields?.length).toBe(2)
        expect(notifications[1]?.title).toBe('Avatio Daily Report [production] (2/5)')
        expect(notifications[1]?.fields).toBeUndefined()
        for (const notification of notifications) {
            expect(Array.from(notification.body ?? '').length).toBeLessThanOrEqual(3_500)
        }
    })
})
