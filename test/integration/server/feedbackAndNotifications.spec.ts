import { createHash } from 'node:crypto'

import { feedbackDateHeader } from 'better-feedback'
import { notificationDateHeader } from 'better-notif'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { auditLogs, catalogItems, setups, users } from '../../../database/schema'
import { getFingerprintFromHeaders } from '../../../server/utils/fingerprint'
import { createTestAuth } from '../../helpers/auth'
import { createTestDb } from '../../helpers/d1'

const TEST_SECRET = 'integration-test-secret-32-characters'
const BASE_URL = 'http://localhost:3000'

type TestDb = ReturnType<typeof createTestDb>
type TestAuth = ReturnType<typeof createTestAuth>

const authRequest = (
    auth: TestAuth,
    path: string,
    options: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: unknown } = {},
) => {
    const headers = new Headers({ origin: BASE_URL, ...options.headers })
    if (options.body !== undefined) headers.set('content-type', 'application/json')
    return auth.handler(
        new Request(`${BASE_URL}/api/auth${path}`, {
            method: options.method ?? 'POST',
            headers,
            body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        }),
    )
}

const createSessionUser = async (
    auth: TestAuth,
    db: TestDb['db'],
    suffix: string,
    overrides?: { role?: string; banned?: boolean },
) => {
    const email = `${suffix}@example.com`
    const password = 'test-password-12345'
    const registered = await auth.api.signUpEmail({
        body: { email, password, name: `User ${suffix}`, username: `user_${suffix}` },
    })
    if (overrides?.role) {
        await db.update(users).set({ role: overrides.role }).where(eq(users.id, registered.user.id))
    }
    const signedIn = await auth.api.signInEmail({
        body: { email, password },
        returnHeaders: true,
    })
    const cookie = signedIn.headers
        .getSetCookie()
        .map((entry) => entry.split(';')[0])
        .join('; ')
    if (overrides?.banned) {
        await db.update(users).set({ banned: true }).where(eq(users.id, registered.user.id))
    }
    return {
        id: registered.user.id,
        headers: (extra?: Record<string, string>) => ({ cookie, ...extra }),
    }
}

describe('better-notif and better-feedback integration', () => {
    let ctx: TestDb | undefined

    const setup = () => {
        ctx?.sqlite.close()
        ctx = createTestDb()
        const auth = createTestAuth(ctx.db, TEST_SECRET, BASE_URL)
        return { ...ctx, auth }
    }

    afterEach(() => {
        ctx?.sqlite.close()
        ctx = undefined
    })

    it('sends, deduplicates, lists, counts, and updates notifications including banned user access rules', async () => {
        const { db, auth } = setup()
        const recipient = await createSessionUser(auth, db, 'notif_user')
        const otherUser = await createSessionUser(auth, db, 'notif_other')

        const firstSend = await auth.api.sendNotification({
            body: {
                recipients: [recipient.id],
                idempotencyKey: 'role:admin:1',
                notification: {
                    type: 'user_role_changed',
                    payload: { content: 'admin' },
                    actionUrl: '/@user_notif_user',
                    banner: true,
                },
            },
        })
        expect(firstSend.results[0]).toMatchObject({ userId: recipient.id, status: 'created' })

        const dupSend = await auth.api.sendNotification({
            body: {
                recipients: [recipient.id],
                idempotencyKey: 'role:admin:1',
                notification: {
                    type: 'user_role_changed',
                    payload: { content: 'admin' },
                    actionUrl: '/@user_notif_user',
                    banner: true,
                },
            },
        })
        expect(dupSend.results[0]).toMatchObject({ userId: recipient.id, status: 'duplicate' })

        const conflictSend = await auth.api.sendNotification({
            body: {
                recipients: [recipient.id],
                idempotencyKey: 'role:admin:1',
                notification: {
                    type: 'user_role_changed',
                    payload: { content: 'user' },
                },
            },
        })
        expect(conflictSend.results[0]).toMatchObject({
            userId: recipient.id,
            status: 'failed',
            error: { code: 'NOTIFICATION_IDEMPOTENCY_CONFLICT' },
        })

        // Plain-object undefined optional properties (e.g. indefinite ban payload) normalize cleanly.
        const banWithUndefined = await auth.api.sendNotification({
            body: {
                recipients: [otherUser.id],
                idempotencyKey: 'ban:1',
                notification: {
                    type: 'user_banned',
                    payload: { content: 'spam', banExpiresIn: undefined },
                },
            },
        })
        expect(banWithUndefined.results[0]).toMatchObject({
            userId: otherUser.id,
            status: 'created',
            notification: {
                type: 'user_banned',
                payload: { content: 'spam' },
            },
        })
        const banDedup = await auth.api.sendNotification({
            body: {
                recipients: [otherUser.id],
                idempotencyKey: 'ban:1',
                notification: {
                    type: 'user_banned',
                    payload: { content: 'spam' },
                },
            },
        })
        expect(banDedup.results[0]).toMatchObject({ userId: otherUser.id, status: 'duplicate' })

        const listRes = await authRequest(auth, '/notification/list?limit=50&archived=unarchived', {
            method: 'GET',
            headers: recipient.headers(),
        })
        expect(listRes.status).toBe(200)
        expect(listRes.headers.get(notificationDateHeader)).toBeTruthy()
        const listJson = (await listRes.json()) as {
            notifications: {
                id: string
                type: string
                banner: boolean
                actionUrl: string | null
                payload: { content?: string }
                readAt: string | null
            }[]
        }
        expect(listJson.notifications).toHaveLength(1)
        const notifId = listJson.notifications[0]!.id
        expect(listJson.notifications[0]).toMatchObject({
            type: 'user_role_changed',
            banner: true,
            actionUrl: '/@user_notif_user',
            payload: { content: 'admin' },
            readAt: null,
        })

        const unreadBefore = await authRequest(auth, '/notification/unread-count', {
            method: 'GET',
            headers: recipient.headers(),
        })
        expect(unreadBefore.status).toBe(200)
        expect(await unreadBefore.json()).toMatchObject({ count: 1 })

        const markReadRes = await authRequest(auth, '/notification/set-read', {
            headers: recipient.headers(),
            body: { id: notifId, read: true },
        })
        expect(markReadRes.status).toBe(200)

        const unreadAfter = await authRequest(auth, '/notification/unread-count', {
            method: 'GET',
            headers: recipient.headers(),
        })
        expect(await unreadAfter.json()).toMatchObject({ count: 0 })

        // Banned user can still list and toggle read state.
        await db.update(users).set({ banned: true }).where(eq(users.id, recipient.id))
        const bannedUnread = await authRequest(auth, '/notification/set-read', {
            headers: recipient.headers(),
            body: { id: notifId, read: false },
        })
        expect(bannedUnread.status).toBe(200)

        // Cross-user access fails closed as 404.
        const crossUserRead = await authRequest(auth, '/notification/set-read', {
            headers: otherUser.headers(),
            body: { id: notifId, read: true },
        })
        expect(crossUserRead.status).toBe(404)

        // User-facing delete and archive are denied (server-only).
        const deleteRes = await authRequest(auth, '/notification/delete', {
            headers: recipient.headers(),
            body: { id: notifId },
        })
        expect(deleteRes.status).toBe(403)
        const archiveRes = await authRequest(auth, '/notification/set-archived', {
            headers: recipient.headers(),
            body: { id: notifId, archived: true },
        })
        expect(archiveRes.status).toBe(403)

        // Unsafe actionUrl values (e.g. javascript: scheme) are rejected by safeHrefSchema.
        await expect(
            auth.api.sendNotification({
                body: {
                    recipients: [recipient.id],
                    idempotencyKey: 'unsafe-url:1',
                    notification: {
                        type: 'system_announcement',
                        payload: { content: 'bad link' },
                        actionUrl: 'javascript:alert(1)',
                    },
                },
            }),
        ).rejects.toMatchObject({
            statusCode: 400,
            body: { code: 'NOTIFICATION_INVALID_FIELDS' },
        })
    })

    it('handles anonymous feedbacks with HMAC fingerprint, idempotency scope, sanitization, and admin transitions', async () => {
        const { db, auth } = setup()
        const admin = await createSessionUser(auth, db, 'fb_admin', { role: 'admin' })
        const regular = await createSessionUser(auth, db, 'fb_user')

        const clientIpHeaders = { 'cf-connecting-ip': '203.0.113.10' }
        const expectedFingerprint = await getFingerprintFromHeaders(new Headers(clientIpHeaders), {
            fallbackSecret: TEST_SECRET,
        })
        const idemKey = '11111111-1111-4111-8111-111111111111'

        const createRes = await authRequest(auth, '/feedback/feedback/create', {
            headers: clientIpHeaders,
            body: {
                idempotencyKey: idemKey,
                data: {
                    comment: '<p>Great</p><script>alert(1)</script>',
                    contextPath: '/setups',
                },
            },
        })
        expect(createRes.status).toBe(200)
        const created = (await createRes.json()) as {
            id: string
            replayed: boolean
            revision: number
            record: { fingerprint: string; comment: string; state: string }
        }
        expect(created.replayed).toBe(false)
        expect(created.revision).toBe(0)
        expect(created.record).toMatchObject({
            fingerprint: expectedFingerprint,
            comment: '<p>Great</p>',
            state: 'open',
        })

        // Same IP + key + content replays receipt.
        const replayRes = await authRequest(auth, '/feedback/feedback/create', {
            headers: clientIpHeaders,
            body: {
                idempotencyKey: idemKey,
                data: {
                    comment: '<p>Great</p><script>alert(1)</script>',
                    contextPath: '/setups',
                },
            },
        })
        expect(replayRes.status).toBe(200)
        expect(await replayRes.json()).toMatchObject({ id: created.id, replayed: true })

        // Same IP + key + different content returns 409 conflict.
        const conflictRes = await authRequest(auth, '/feedback/feedback/create', {
            headers: clientIpHeaders,
            body: {
                idempotencyKey: idemKey,
                data: { comment: 'Different', contextPath: '/setups' },
            },
        })
        expect(conflictRes.status).toBe(409)

        // Different anonymous IP creates its own record instead of colliding.
        const otherIpRes = await authRequest(auth, '/feedback/feedback/create', {
            headers: { 'cf-connecting-ip': '203.0.113.11' },
            body: {
                idempotencyKey: idemKey,
                data: { comment: 'From another IP', contextPath: '/about' },
            },
        })
        expect(otherIpRes.status).toBe(200)
        const otherIpJson = (await otherIpRes.json()) as { id: string; replayed: boolean }
        expect(otherIpJson.replayed).toBe(false)
        expect(otherIpJson.id).not.toBe(created.id)

        // Non-admin list and transition fail closed.
        const userList = await authRequest(auth, '/feedback/feedback/list', {
            headers: regular.headers(),
            body: {},
        })
        expect(userList.status).toBe(403)
        const userTransition = await authRequest(auth, '/feedback/feedback/transition', {
            headers: regular.headers(),
            body: { id: created.id, revision: 0, state: 'closed' },
        })
        expect(userTransition.status).toBe(404)

        // Admin lists and closes with revision concurrency + audit log.
        const adminList = await authRequest(auth, '/feedback/feedback/list', {
            headers: admin.headers(),
            body: {
                filters: [{ field: 'state', operator: 'eq', value: 'open' }],
                orderBy: { field: 'createdAt', direction: 'desc' },
            },
        })
        expect(adminList.status).toBe(200)
        expect(adminList.headers.get(feedbackDateHeader)).toBeTruthy()
        expect(
            ((await adminList.json()) as { records: { id: string }[] }).records.length,
        ).toBeGreaterThanOrEqual(2)

        const closeRes = await authRequest(auth, '/feedback/feedback/transition', {
            headers: admin.headers(),
            body: { id: created.id, revision: 0, state: 'closed' },
        })
        expect(closeRes.status).toBe(200)
        expect(await closeRes.json()).toMatchObject({
            revision: 1,
            record: { id: created.id, state: 'closed' },
        })

        const staleRes = await authRequest(auth, '/feedback/feedback/transition', {
            headers: admin.headers(),
            body: { id: created.id, revision: 0, state: 'open' },
        })
        expect(staleRes.status).toBe(409)

        const logs = await db.select().from(auditLogs).where(eq(auditLogs.action, 'feedback_close'))
        expect(logs).toHaveLength(1)
        expect(logs[0]).toMatchObject({
            userId: admin.id,
            targetType: 'feedback',
            targetId: created.id,
        })
    })

    it('enforces validation, auth, target rules, duplicate prevention, and audit logging for all report models', async () => {
        const { db, auth } = setup()
        const admin = await createSessionUser(auth, db, 'rep_admin', { role: 'admin' })
        const reporter = await createSessionUser(auth, db, 'rep_reporter')
        const targetOwner = await createSessionUser(auth, db, 'rep_owner')
        const bannedReporter = await createSessionUser(auth, db, 'rep_banned', { banned: true })

        const itemId = createHash('sha256').update('item').digest('hex').slice(0, 16)
        await db.insert(catalogItems).values({ id: itemId })
        await db.insert(setups).values([
            { id: 'setup-public', userId: targetOwner.id, name: 'Public Setup', public: true },
            { id: 'setup-private', userId: targetOwner.id, name: 'Private Setup', public: false },
        ])

        // Unauthenticated callers fail idempotency scope (403); banned reporters fail access policy (403).
        expect(
            (
                await authRequest(auth, '/feedback/item-report/create', {
                    body: {
                        idempotencyKey: '22222222-2222-4222-8222-222222222221',
                        data: { catalogItemId: itemId, nameError: true },
                    },
                })
            ).status,
        ).toBe(403)
        expect(
            (
                await authRequest(auth, '/feedback/item-report/create', {
                    headers: bannedReporter.headers(),
                    body: {
                        idempotencyKey: '22222222-2222-4222-8222-222222222222',
                        data: { catalogItemId: itemId, nameError: true },
                    },
                })
            ).status,
        ).toBe(403)

        // Validation / target invariants.
        expect(
            (
                await authRequest(auth, '/feedback/item-report/create', {
                    headers: reporter.headers(),
                    body: {
                        idempotencyKey: '22222222-2222-4222-8222-222222222223',
                        data: {
                            catalogItemId: itemId,
                            nameError: false,
                            irrelevant: false,
                            other: false,
                        },
                    },
                })
            ).status,
        ).toBe(400)
        expect(
            (
                await authRequest(auth, '/feedback/item-report/create', {
                    headers: reporter.headers(),
                    body: {
                        idempotencyKey: '22222222-2222-4222-8222-222222222224',
                        data: { catalogItemId: 'missing-item', nameError: true },
                    },
                })
            ).status,
        ).toBe(404)
        expect(
            (
                await authRequest(auth, '/feedback/setup-report/create', {
                    headers: targetOwner.headers(),
                    body: {
                        idempotencyKey: '22222222-2222-4222-8222-222222222225',
                        data: { setupId: 'setup-public', spam: true },
                    },
                })
            ).status,
        ).toBe(400)
        expect(
            (
                await authRequest(auth, '/feedback/setup-report/create', {
                    headers: reporter.headers(),
                    body: {
                        idempotencyKey: '22222222-2222-4222-8222-222222222226',
                        data: { setupId: 'setup-private', spam: true },
                    },
                })
            ).status,
        ).toBe(404)
        expect(
            (
                await authRequest(auth, '/feedback/user-report/create', {
                    headers: reporter.headers(),
                    body: {
                        idempotencyKey: '22222222-2222-4222-8222-222222222227',
                        data: { reporteeId: reporter.id, hate: true },
                    },
                })
            ).status,
        ).toBe(400)
        expect(
            (
                await authRequest(auth, '/feedback/user-report/create', {
                    headers: reporter.headers(),
                    body: {
                        idempotencyKey: '22222222-2222-4222-8222-222222222228',
                        data: { reporteeId: 'missing-user', hate: true },
                    },
                })
            ).status,
        ).toBe(404)

        // Valid creation + duplicate open report prevention + transition + re-report after resolve.
        const itemCreate = await authRequest(auth, '/feedback/item-report/create', {
            headers: reporter.headers(),
            body: {
                idempotencyKey: '33333333-3333-4333-8333-333333333331',
                data: { catalogItemId: itemId, nameError: true, comment: 'Wrong title' },
            },
        })
        expect(itemCreate.status).toBe(200)
        const itemReportId = ((await itemCreate.json()) as { id: string }).id

        expect(
            (
                await authRequest(auth, '/feedback/item-report/create', {
                    headers: reporter.headers(),
                    body: {
                        idempotencyKey: '33333333-3333-4333-8333-333333333332',
                        data: { catalogItemId: itemId, irrelevant: true },
                    },
                })
            ).status,
        ).toBe(409)

        expect(
            (
                await authRequest(auth, '/feedback/setup-report/create', {
                    headers: reporter.headers(),
                    body: {
                        idempotencyKey: '33333333-3333-4333-8333-333333333333',
                        data: { setupId: 'setup-public', spam: true },
                    },
                })
            ).status,
        ).toBe(200)

        expect(
            (
                await authRequest(auth, '/feedback/user-report/create', {
                    headers: reporter.headers(),
                    body: {
                        idempotencyKey: '33333333-3333-4333-8333-333333333334',
                        data: { reporteeId: targetOwner.id, hate: true },
                    },
                })
            ).status,
        ).toBe(200)

        // Non-admin transition fails closed; admin transition succeeds and logs audit event.
        expect(
            (
                await authRequest(auth, '/feedback/item-report/transition', {
                    headers: reporter.headers(),
                    body: { id: itemReportId, revision: 0, state: 'resolved' },
                })
            ).status,
        ).toBe(404)

        const resolvedRes = await authRequest(auth, '/feedback/item-report/transition', {
            headers: admin.headers(),
            body: { id: itemReportId, revision: 0, state: 'resolved' },
        })
        expect(resolvedRes.status).toBe(200)
        expect(await resolvedRes.json()).toMatchObject({
            revision: 1,
            record: { id: itemReportId, state: 'resolved' },
        })

        const logs = await db.select().from(auditLogs).where(eq(auditLogs.action, 'report_resolve'))
        expect(logs).toHaveLength(1)
        expect(logs[0]).toMatchObject({
            userId: admin.id,
            targetType: 'report',
            targetId: `item:${itemReportId}`,
        })

        // Re-reporting the same item succeeds once the prior report is resolved.
        expect(
            (
                await authRequest(auth, '/feedback/item-report/create', {
                    headers: reporter.headers(),
                    body: {
                        idempotencyKey: '33333333-3333-4333-8333-333333333335',
                        data: { catalogItemId: itemId, other: true, comment: 'Still broken' },
                    },
                })
            ).status,
        ).toBe(200)
    })
})
