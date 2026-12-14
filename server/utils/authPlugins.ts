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

interface SessionUserFlags {
    id: string
    role?: string | null
    banned?: boolean | null
}

const readSessionUser = (session: ContactSession): SessionUserFlags | null => {
    if (!session?.user?.id) return null
    const raw = session.user as { id: string; role?: unknown; banned?: unknown }
    return {
        id: raw.id,
        role: typeof raw.role === 'string' ? raw.role : null,
        banned: typeof raw.banned === 'boolean' ? raw.banned : null,
    }
}

const isAdminSession = (session: ContactSession) => {
    const user = readSessionUser(session)
    return Boolean(user && !user.banned && user.role === 'admin')
}

const requireActiveReporter = (session: ContactSession): string => {
    const user = readSessionUser(session)
    if (!user)
        throw new APIError('UNAUTHORIZED', {
            code: 'UNAUTHORIZED',
            message: 'Authentication required.',
        })
    if (user.banned)
        throw new APIError('FORBIDDEN', {
            code: 'FORBIDDEN',
            message: 'Banned users cannot submit reports.',
        })
    return user.id
}

const getErrorStatusCode = (error: unknown): number | undefined => {
    if (typeof error !== 'object' || error === null) return undefined
    if ('statusCode' in error && typeof error.statusCode === 'number') return error.statusCode
    if ('status' in error && typeof error.status === 'number') return error.status
    return undefined
}

const sanitizedString = (schema: z.ZodString) =>
    z
        .string()
        .transform((value) => sanitizeObject(value))
        .pipe(schema)

const spamReasonFields = {
    spam: { type: 'boolean', required: true, defaultValue: false },
    hate: { type: 'boolean', required: true, defaultValue: false },
    infringe: { type: 'boolean', required: true, defaultValue: false },
    badImage: { type: 'boolean', required: true, defaultValue: false },
    other: { type: 'boolean', required: true, defaultValue: false },
    comment: {
        type: 'string',
        required: false,
        validate: sanitizedString(z.string().max(1000)),
    },
} as const

const notificationPayloadSchema = z.object({
    user: z
        .object({
            username: z.string().nullable().optional(),
            name: z.string(),
        })
        .optional(),
    setup: z
        .object({
            id: z.string(),
            name: z.string(),
        })
        .optional(),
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

    const enforceReportLegalAgreement = async (db: AppDatabase, userId: string) => {
        if (runtime?.skipLegalCheck) return
        const event = resolveEvent()
        if (!event) return
        try {
            const { assertLegalAgreement } = await import('./legal')
            await assertLegalAgreement(event, db, userId)
        } catch (error) {
            if (error instanceof APIError) throw error
            if (getErrorStatusCode(error) === 503)
                throw new APIError('SERVICE_UNAVAILABLE', {
                    message:
                        error instanceof Error
                            ? error.message
                            : 'Legal documents are temporarily unavailable.',
                })
            throw new APIError('FORBIDDEN', {
                code: 'LEGAL_AGREEMENT_REQUIRED',
                message:
                    error instanceof Error
                        ? error.message
                        : 'You must agree to the latest legal documents before continuing.',
            })
        }
    }

    const logReportTransition = async (
        kind: 'item' | 'setup' | 'user',
        session: ContactSession,
        record: { id: string; state: string } | null,
    ) => {
        if (!record) return
        const { default: createAuditLog } = await import('./createAuditLog')
        await createAuditLog(await resolveDb(), {
            userId: readSessionUser(session)?.id ?? null,
            action: 'report_resolve',
            targetType: 'report',
            targetId: `${kind}:${record.id}`,
            details: JSON.stringify({
                state: record.state,
                isResolved: record.state === 'resolved',
            }),
        })
    }

    const reportListConfig = (targetField: 'catalogItemId' | 'setupId' | 'reporteeId') =>
        ({
            filters: ['state', 'userId', targetField, 'createdAt'],
            orderBy: ['createdAt', 'updatedAt'],
            count: true,
        }) as const

    const reportAccess = {
        create: ({ session }: { session: ContactSession }) => {
            requireActiveReporter(session)
            return true
        },
        list: ({ session }: { session: ContactSession }) =>
            isAdminSession(session) ? { where: [] } : (false as const),
        read: ({ session }: { session: ContactSession }) => isAdminSession(session),
        transition: ({ session }: { session: ContactSession }) => isAdminSession(session),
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
                    throw new APIError('TOO_MANY_REQUESTS', {
                        code: 'CONTACT_RATE_LIMIT',
                        message: 'Too many requests. Please try again later.',
                    })
                throw new APIError('INTERNAL_SERVER_ERROR', {
                    message: 'Rate limit service unavailable.',
                })
            }
        },
        onHookError: ({ model, id, hook, error }) => {
            contactLog.error('Contact hook failed', { model, id, hook, error })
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
                list: {
                    filters: ['state', 'createdAt', 'fingerprint'],
                    orderBy: ['createdAt', 'updatedAt'],
                    count: true,
                },
                states: {
                    open: { default: true },
                    closed: {},
                },
                access: {
                    create: () => true,
                    list: ({ session }) => (isAdminSession(session) ? { where: [] } : false),
                    read: ({ session }) => isAdminSession(session),
                    transition: ({ session }) => isAdminSession(session),
                },
                hooks: {
                    create: {
                        after: ({ record }) => {
                            if (record) feedbackLog.log(`Feedback created: ${record.fingerprint}`)
                        },
                    },
                    transition: {
                        after: async ({ session, record }) => {
                            if (!record) return
                            const { default: createAuditLog } = await import('./createAuditLog')
                            await createAuditLog(await resolveDb(), {
                                userId: readSessionUser(session)?.id ?? null,
                                action: 'feedback_close',
                                targetType: 'feedback',
                                targetId: record.id,
                                details: JSON.stringify({
                                    state: record.state,
                                    isClosed: record.state === 'closed',
                                }),
                            })
                        },
                    },
                },
            },
            item_report: {
                schema: {
                    modelName: 'itemReport',
                    fields: {
                        userId: {
                            fieldName: 'reporterId',
                            references: { model: 'user', field: 'id', onDelete: 'cascade' },
                        },
                    },
                },
                fields: {
                    catalogItemId: {
                        type: 'string',
                        required: true,
                        validate: z.string().min(1),
                    },
                    nameError: { type: 'boolean', required: true, defaultValue: false },
                    irrelevant: { type: 'boolean', required: true, defaultValue: false },
                    other: { type: 'boolean', required: true, defaultValue: false },
                    comment: spamReasonFields.comment,
                },
                list: reportListConfig('catalogItemId'),
                states: {
                    open: { default: true },
                    resolved: {},
                },
                access: reportAccess,
                hooks: {
                    create: {
                        before: async ({ session, changes }) => {
                            const userId = requireActiveReporter(session)
                            const db = await resolveDb()
                            await enforceReportLegalAgreement(db, userId)
                            if (!changes.nameError && !changes.irrelevant && !changes.other)
                                throw new APIError('BAD_REQUEST', {
                                    code: 'CONTACT_VALIDATION',
                                    message: 'At least one report reason is required.',
                                })
                            const itemId = changes.catalogItemId
                            if (!itemId)
                                throw new APIError('BAD_REQUEST', {
                                    code: 'CONTACT_VALIDATION',
                                    message: 'Catalog item ID is required.',
                                })
                            const [item, duplicate] = await Promise.all([
                                db.query.catalogItems.findFirst({
                                    where: { id: { eq: itemId } },
                                    columns: { id: true },
                                }),
                                db.query.itemReports.findFirst({
                                    where: {
                                        reporterId: { eq: userId },
                                        catalogItemId: { eq: itemId },
                                        state: { eq: 'open' },
                                    },
                                    columns: { id: true },
                                }),
                            ])
                            if (!item)
                                throw new APIError('NOT_FOUND', {
                                    code: 'NOT_FOUND',
                                    message: 'Catalog item not found.',
                                })
                            if (duplicate)
                                throw new APIError('CONFLICT', {
                                    code: 'CONTACT_DUPLICATE_REPORT',
                                    message: 'You already have an unresolved report for this item.',
                                })
                        },
                    },
                    transition: {
                        after: ({ session, record }) =>
                            logReportTransition('item', session, record),
                    },
                },
            },
            setup_report: {
                schema: {
                    modelName: 'setupReport',
                    fields: {
                        userId: {
                            fieldName: 'reporterId',
                            references: { model: 'user', field: 'id', onDelete: 'cascade' },
                        },
                    },
                },
                fields: {
                    setupId: {
                        type: 'string',
                        required: true,
                        validate: z.string().min(1),
                    },
                    ...spamReasonFields,
                },
                list: reportListConfig('setupId'),
                states: {
                    open: { default: true },
                    resolved: {},
                },
                access: reportAccess,
                hooks: {
                    create: {
                        before: async ({ session, changes }) => {
                            const userId = requireActiveReporter(session)
                            const db = await resolveDb()
                            await enforceReportLegalAgreement(db, userId)
                            if (
                                !changes.spam &&
                                !changes.hate &&
                                !changes.infringe &&
                                !changes.badImage &&
                                !changes.other
                            )
                                throw new APIError('BAD_REQUEST', {
                                    code: 'CONTACT_VALIDATION',
                                    message: 'At least one report reason is required.',
                                })
                            const setupId = changes.setupId
                            if (!setupId)
                                throw new APIError('BAD_REQUEST', {
                                    code: 'CONTACT_VALIDATION',
                                    message: 'Setup ID is required.',
                                })
                            const [setup, duplicate] = await Promise.all([
                                db.query.setups.findFirst({
                                    where: { id: { eq: setupId } },
                                    columns: { id: true, userId: true, public: true, hidAt: true },
                                }),
                                db.query.setupReports.findFirst({
                                    where: {
                                        reporterId: { eq: userId },
                                        setupId: { eq: setupId },
                                        state: { eq: 'open' },
                                    },
                                    columns: { id: true },
                                }),
                            ])
                            if (!setup || setup.hidAt || (!setup.public && setup.userId !== userId))
                                throw new APIError('NOT_FOUND', {
                                    code: 'NOT_FOUND',
                                    message: 'Setup not found.',
                                })
                            if (setup.userId === userId)
                                throw new APIError('BAD_REQUEST', {
                                    code: 'CONTACT_SELF_REPORT',
                                    message: 'You cannot report your own setup.',
                                })
                            if (duplicate)
                                throw new APIError('CONFLICT', {
                                    code: 'CONTACT_DUPLICATE_REPORT',
                                    message:
                                        'You already have an unresolved report for this setup.',
                                })
                        },
                    },
                    transition: {
                        after: ({ session, record }) =>
                            logReportTransition('setup', session, record),
                    },
                },
            },
            user_report: {
                schema: {
                    modelName: 'userReport',
                    fields: {
                        userId: {
                            fieldName: 'reporterId',
                            references: { model: 'user', field: 'id', onDelete: 'cascade' },
                        },
                    },
                },
                fields: {
                    reporteeId: {
                        type: 'string',
                        required: true,
                        validate: z.string().min(1),
                    },
                    ...spamReasonFields,
                },
                list: reportListConfig('reporteeId'),
                states: {
                    open: { default: true },
                    resolved: {},
                },
                access: reportAccess,
                hooks: {
                    create: {
                        before: async ({ session, changes }) => {
                            const userId = requireActiveReporter(session)
                            const db = await resolveDb()
                            await enforceReportLegalAgreement(db, userId)
                            if (
                                !changes.spam &&
                                !changes.hate &&
                                !changes.infringe &&
                                !changes.badImage &&
                                !changes.other
                            )
                                throw new APIError('BAD_REQUEST', {
                                    code: 'CONTACT_VALIDATION',
                                    message: 'At least one report reason is required.',
                                })
                            const reporteeId = changes.reporteeId
                            if (!reporteeId)
                                throw new APIError('BAD_REQUEST', {
                                    code: 'CONTACT_VALIDATION',
                                    message: 'Target user ID is required.',
                                })
                            if (reporteeId === userId)
                                throw new APIError('BAD_REQUEST', {
                                    code: 'CONTACT_SELF_REPORT',
                                    message: 'You cannot report yourself.',
                                })
                            const [targetUser, duplicate] = await Promise.all([
                                db.query.users.findFirst({
                                    where: { id: { eq: reporteeId } },
                                    columns: { id: true },
                                }),
                                db.query.userReports.findFirst({
                                    where: {
                                        reporterId: { eq: userId },
                                        reporteeId: { eq: reporteeId },
                                        state: { eq: 'open' },
                                    },
                                    columns: { id: true },
                                }),
                            ])
                            if (!targetUser)
                                throw new APIError('NOT_FOUND', {
                                    code: 'NOT_FOUND',
                                    message: 'User not found.',
                                })
                            if (duplicate)
                                throw new APIError('CONFLICT', {
                                    code: 'CONTACT_DUPLICATE_REPORT',
                                    message: 'You already have an unresolved report for this user.',
                                })
                        },
                    },
                    transition: {
                        after: ({ session, record }) =>
                            logReportTransition('user', session, record),
                    },
                },
            },
        },
    })
}
