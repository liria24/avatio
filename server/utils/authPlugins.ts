import { APIError } from 'better-auth/api'
import { contact, type ContactResolveContext, type ContactSession } from 'better-contact'
import { notification } from 'better-notif'
import { useRequest } from 'nitro/context'
import type { H3Event } from 'nitro/h3'
import { z } from 'zod'

import { logger } from '../../shared/utils/logger'
import type { AppDatabase } from './database'
import { useEvent } from './eventHandler'
import { getFingerprintFromHeaders } from './fingerprint'
import sanitizeObject from './sanitizeObject'

export interface AvatioAuthPluginRuntime {
    getDb?: () => AppDatabase
    getEvent?: () => H3Event | null
    fingerprintSecret?: string
    skipRateLimit?: boolean
    skipLegalCheck?: boolean
}

const notifLog = logger('better-notif')
const contactLog = logger('better-contact')
const feedbackLog = logger('feedback')

function fail(
    status: ConstructorParameters<typeof APIError>[0],
    code: string,
    message: string,
): never {
    throw new APIError(status, { code, message })
}

const defaultGetEvent = (): H3Event | null => {
    try {
        return useEvent()
    } catch {
        try {
            const req = useRequest() as Request & { runtime?: Record<string, unknown> }
            return { req, runtime: req.runtime, context: {} } as unknown as H3Event
        } catch {
            return null
        }
    }
}

const isAdminSession = (session: ContactSession) =>
    Boolean(session && !session.user.banned && session.user.role === 'admin')

const requireActiveReporter = (session: ContactSession): string => {
    if (!session) fail('UNAUTHORIZED', 'UNAUTHORIZED', 'Authentication required.')
    if (session.user.banned) fail('FORBIDDEN', 'FORBIDDEN', 'Banned users cannot submit reports.')
    return session.user.id
}

const getErrorStatusCode = (error: unknown): number | undefined =>
    typeof error === 'object' && error !== null
        ? 'statusCode' in error && typeof error.statusCode === 'number'
            ? error.statusCode
            : 'status' in error && typeof error.status === 'number'
              ? error.status
              : undefined
        : undefined

const sanitizedString = (schema: z.ZodString) =>
    z
        .string()
        .transform((value) => sanitizeObject(value))
        .pipe(schema)

const requireAnyReason = (keys: readonly string[]) =>
    z.record(z.string(), z.unknown()).refine((data) => keys.some((key) => Boolean(data[key])), {
        message: 'At least one report reason is required.',
    })

const boolFlag = { type: 'boolean', required: true, defaultValue: false } as const
const requiredId = { type: 'string', required: true, validate: z.string().min(1) } as const
const spamReasonKeys = ['spam', 'hate', 'infringe', 'badImage', 'other'] as const
const spamReasonFields = {
    spam: boolFlag,
    hate: boolFlag,
    infringe: boolFlag,
    badImage: boolFlag,
    other: boolFlag,
    comment: {
        type: 'string',
        required: false,
        validate: sanitizedString(z.string().max(1000)),
    },
} as const

const notificationPayloadSchema = z.object({
    user: z.object({ username: z.string().nullable().optional(), name: z.string() }).optional(),
    setup: z.object({ id: z.string(), name: z.string() }).optional(),
    banExpiresIn: z.number().optional(),
    content: z.string().optional(),
    customTranslations: z
        .record(
            z.string(),
            z.object({
                title: z.string(),
                message: z.string().optional(),
                actionLabel: z.string().optional(),
            }),
        )
        .optional(),
})

export const createAvatioNotificationPlugin = () =>
    notification({
        fields: {
            payload: {
                type: 'json',
                required: true,
                defaultValue: () => ({}),
                validate: notificationPayloadSchema,
            },
            actionUrl: {
                type: 'string',
                required: false,
                validate: z.string().max(2048).nullable(),
            },
            banner: {
                type: 'boolean',
                required: true,
                defaultValue: false,
            },
        },
        types: {
            system_announcement: {},
            user_badge_granted: {},
            setup_coauthor_added: {},
            user_role_changed: {},
            user_banned: {},
            user_unbanned: {},
            user_followed: {},
            setup_created: {},
        },
        list: { filters: ['banner'] as const },
        access: {
            // Banned or legal-pending users may still list and toggle read state; hard deletes are server-only.
            delete: () => false,
            setArchived: () => false,
        },
        onHookError: ({ operation, id, userId, hook, error }) => {
            notifLog.error('Notification hook failed', { operation, id, userId, hook, error })
        },
    })

export const createAvatioContactPlugin = (runtime?: AvatioAuthPluginRuntime) => {
    const resolveEvent = () => (runtime?.getEvent ? runtime.getEvent() : defaultGetEvent())
    const resolveDb = async (): Promise<AppDatabase> => {
        if (runtime?.getDb) return runtime.getDb()
        const { useDB } = await import('./database')
        return useDB()
    }
    const resolveFingerprint = (headers: Headers) =>
        getFingerprintFromHeaders(headers, {
            event: resolveEvent(),
            fallbackSecret: runtime?.fingerprintSecret,
        })

    const prepareReport = async (session: ContactSession) => {
        const userId = requireActiveReporter(session)
        const db = await resolveDb()
        if (!runtime?.skipLegalCheck) {
            const event = resolveEvent()
            if (event) {
                try {
                    const { assertLegalAgreement } = await import('./legal')
                    await assertLegalAgreement(event, db, userId)
                } catch (error) {
                    if (error instanceof APIError) throw error
                    const message = error instanceof Error ? error.message : undefined
                    if (getErrorStatusCode(error) === 503)
                        fail(
                            'SERVICE_UNAVAILABLE',
                            'SERVICE_UNAVAILABLE',
                            message ?? 'Legal documents are temporarily unavailable.',
                        )
                    fail(
                        'FORBIDDEN',
                        'LEGAL_AGREEMENT_REQUIRED',
                        message ??
                            'You must agree to the latest legal documents before continuing.',
                    )
                }
            }
        }
        return { userId, db }
    }

    const checkReport = async (
        session: ContactSession,
        targetName: string,
        entity: string,
        load: (
            userId: string,
            db: AppDatabase,
        ) => Promise<readonly [target: unknown, duplicate: unknown, self?: boolean]>,
    ) => {
        const { userId, db } = await prepareReport(session)
        const [target, duplicate, self] = await load(userId, db)
        if (!target) fail('NOT_FOUND', 'NOT_FOUND', `${targetName} not found.`)
        if (self)
            fail(
                'BAD_REQUEST',
                'CONTACT_SELF_REPORT',
                entity === 'user'
                    ? 'You cannot report yourself.'
                    : `You cannot report your own ${entity}.`,
            )
        if (duplicate)
            fail(
                'CONFLICT',
                'CONTACT_DUPLICATE_REPORT',
                `You already have an unresolved report for this ${entity}.`,
            )
    }

    return contact({
        limits: { createsPerMinute: false },
        guard: async ({ model, session, headers }) => {
            if (runtime?.skipRateLimit) return
            const event = resolveEvent() ?? undefined
            const key =
                model === 'feedback'
                    ? `feedback:${await resolveFingerprint(headers)}`
                    : `reports:${requireActiveReporter(session)}`
            try {
                const { enforceRateLimit } = await import('./rateLimit')
                await enforceRateLimit({ binding: 'RATE_LIMIT_USER_ACTION', key, event })
            } catch (error) {
                if (error instanceof APIError) throw error
                if (getErrorStatusCode(error) === 429)
                    fail(
                        'TOO_MANY_REQUESTS',
                        'CONTACT_RATE_LIMIT',
                        'Too many requests. Please try again later.',
                    )
                fail(
                    'INTERNAL_SERVER_ERROR',
                    'INTERNAL_SERVER_ERROR',
                    'Rate limit service unavailable.',
                )
            }
        },
        onHookError: ({ model, id, hook, error }) => {
            contactLog.error('Contact hook failed', { model, id, hook, error })
        },
        defaults: {
            schema: {
                fields: {
                    userId: {
                        fieldName: 'reporterId',
                        references: { model: 'user', field: 'id', onDelete: 'cascade' },
                    },
                },
            },
            states: {
                open: { default: true },
                resolved: {},
            },
            list: {
                orderBy: ['createdAt', 'updatedAt'],
                count: true,
            },
            access: {
                create: ({ session }) => {
                    requireActiveReporter(session)
                    return true
                },
                list: ({ session }) => (isAdminSession(session) ? { where: [] } : false),
                read: ({ session }) => isAdminSession(session),
                transition: ({ session }) => isAdminSession(session),
            },
            hooks: {
                transition: {
                    after: async ({ model, session, record }) => {
                        if (!record) return
                        const { default: createAuditLog } = await import('./createAuditLog')
                        const isFeedback = model === 'feedback'
                        await createAuditLog(await resolveDb(), {
                            userId: session?.user.id ?? null,
                            action: isFeedback ? 'feedback_close' : 'report_resolve',
                            targetType: isFeedback ? 'feedback' : 'report',
                            targetId: isFeedback
                                ? record.id
                                : `${model.replace('_report', '')}:${record.id}`,
                            details: JSON.stringify(
                                isFeedback
                                    ? { state: record.state, isClosed: record.state === 'closed' }
                                    : {
                                          state: record.state,
                                          isResolved: record.state === 'resolved',
                                      },
                            ),
                        })
                    },
                },
            },
        },
        models: {
            feedback: {
                schema: {
                    modelName: 'feedback',
                    fields: {
                        userId: {
                            references: { model: 'user', field: 'id', onDelete: 'set null' },
                        },
                    },
                },
                fields: {
                    fingerprint: {
                        type: 'string',
                        required: true,
                        input: false,
                        resolve: ({ headers }: ContactResolveContext) =>
                            resolveFingerprint(headers),
                    },
                    comment: {
                        type: 'string',
                        required: true,
                        validate: sanitizedString(z.string().min(1).max(1000)),
                    },
                    contextPath: {
                        type: 'string',
                        required: false,
                        validate: sanitizedString(z.string().max(256)),
                    },
                },
                idempotency: {
                    anonymousScope: ({ headers }) => resolveFingerprint(headers),
                },
                list: { filters: ['state', 'createdAt', 'fingerprint'] },
                states: {
                    open: { default: true },
                    closed: {},
                },
                access: { create: () => true },
                hooks: {
                    create: {
                        after: ({ record }) => {
                            if (record) feedbackLog.log(`Feedback created: ${record.fingerprint}`)
                        },
                    },
                },
            },
            item_report: {
                schema: { modelName: 'itemReport' },
                fields: {
                    catalogItemId: requiredId,
                    nameError: boolFlag,
                    irrelevant: boolFlag,
                    other: boolFlag,
                    comment: spamReasonFields.comment,
                },
                validate: requireAnyReason(['nameError', 'irrelevant', 'other']),
                list: { filters: ['state', 'userId', 'catalogItemId', 'createdAt'] },
                hooks: {
                    create: {
                        before: ({ session, changes }) =>
                            checkReport(session, 'Catalog item', 'item', (userId, db) =>
                                Promise.all([
                                    db.query.catalogItems.findFirst({
                                        where: { id: { eq: changes.catalogItemId } },
                                        columns: { id: true },
                                    }),
                                    db.query.itemReports.findFirst({
                                        where: {
                                            reporterId: { eq: userId },
                                            catalogItemId: { eq: changes.catalogItemId },
                                            state: { eq: 'open' },
                                        },
                                        columns: { id: true },
                                    }),
                                ]),
                            ),
                    },
                },
            },
            setup_report: {
                schema: { modelName: 'setupReport' },
                fields: {
                    setupId: requiredId,
                    ...spamReasonFields,
                },
                validate: requireAnyReason(spamReasonKeys),
                list: { filters: ['state', 'userId', 'setupId', 'createdAt'] },
                hooks: {
                    create: {
                        before: ({ session, changes }) =>
                            checkReport(session, 'Setup', 'setup', async (userId, db) => {
                                const [setup, duplicate] = await Promise.all([
                                    db.query.setups.findFirst({
                                        where: { id: { eq: changes.setupId } },
                                        columns: {
                                            id: true,
                                            userId: true,
                                            public: true,
                                            hidAt: true,
                                        },
                                    }),
                                    db.query.setupReports.findFirst({
                                        where: {
                                            reporterId: { eq: userId },
                                            setupId: { eq: changes.setupId },
                                            state: { eq: 'open' },
                                        },
                                        columns: { id: true },
                                    }),
                                ])
                                const visible =
                                    setup &&
                                    !setup.hidAt &&
                                    (setup.public || setup.userId === userId)
                                return [
                                    visible,
                                    duplicate,
                                    Boolean(visible && setup.userId === userId),
                                ]
                            }),
                    },
                },
            },
            user_report: {
                schema: { modelName: 'userReport' },
                fields: {
                    reporteeId: requiredId,
                    ...spamReasonFields,
                },
                validate: requireAnyReason(spamReasonKeys),
                list: { filters: ['state', 'userId', 'reporteeId', 'createdAt'] },
                hooks: {
                    create: {
                        before: ({ session, changes }) =>
                            checkReport(session, 'User', 'user', (userId, db) =>
                                changes.reporteeId === userId
                                    ? Promise.resolve([true, false, true])
                                    : Promise.all([
                                          db.query.users.findFirst({
                                              where: { id: { eq: changes.reporteeId } },
                                              columns: { id: true },
                                          }),
                                          db.query.userReports.findFirst({
                                              where: {
                                                  reporterId: { eq: userId },
                                                  reporteeId: { eq: changes.reporteeId },
                                                  state: { eq: 'open' },
                                              },
                                              columns: { id: true },
                                          }),
                                      ]),
                            ),
                    },
                },
            },
        },
    })
}
