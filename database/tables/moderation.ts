import { sql } from 'drizzle-orm'
import { index, integer, snakeCase, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

import { users } from './auth'
import { catalogItems } from './catalog'
import { boolean, fk, identity, now, timestamp, timestamps, uuid } from './columns'
import { setups } from './setups'

export const auditActionType = [
    'user_create',
    'user_ban',
    'user_unban',
    'user_delete',
    'user_role_change',
    'user_sessions_revoke',
    'user_shop_verify',
    'user_shop_unverify',
    'user_badge_grant',
    'user_badge_revoke',
    'setup_hide',
    'setup_unhide',
    'setup_delete',
    'report_resolve',
    'feedback_close',
    'changelog_create',
    'config_update',
    'item_update',
    'catalog_revalidate',
    'email_update',
    'email_reply',
    'report_job_run',
    'cleanup',
    'image_upload_url_create',
    'image_upload_complete',
    'image_move',
    'image_delete',
    'image_cleanup',
    'discord_admin_sync',
    'discord_unlink',
] as const

export const auditTargetType = [
    'user',
    'setup',
    'report',
    'feedback',
    'badge',
    'system',
    'image',
    'changelog',
    'config',
    'item',
    'email',
] as const

export const feedbackState = ['open', 'closed'] as const
export const reportState = ['open', 'resolved'] as const

const reportBaseColumns = () => ({
    id: uuid().primaryKey(),
    reporterId: text().notNull(),
    state: text({ enum: reportState }).default('open').notNull(),
    revision: integer().default(0).notNull(),
    createdAt: timestamp().default(now).notNull(),
    updatedAt: timestamp().default(now).notNull(),
    submissionToken: text().unique(),
    submissionFingerprint: text(),
    comment: text(),
})

const spamReportReasonColumns = () => ({
    spam: boolean().default(false).notNull(),
    hate: boolean().default(false).notNull(),
    infringe: boolean().default(false).notNull(),
    badImage: boolean().default(false).notNull(),
    other: boolean().default(false).notNull(),
})

export const feedbacks = snakeCase.table(
    'feedbacks',
    {
        id: uuid().primaryKey(),
        userId: text(),
        state: text({ enum: feedbackState }).default('open').notNull(),
        revision: integer().default(0).notNull(),
        createdAt: timestamp().default(now).notNull(),
        updatedAt: timestamp().default(now).notNull(),
        submissionToken: text().unique(),
        submissionFingerprint: text(),
        fingerprint: text().notNull(),
        comment: text().notNull(),
        contextPath: text(),
    },
    (table) => [
        index('feedbacks_user_id_index').on(table.userId),
        index('feedbacks_fingerprint_index').on(table.fingerprint),
        index('feedbacks_state_created_idx').on(table.state, table.createdAt),
        fk('feedbacks_user_id_fkey', table.userId, users.id, 'set null'),
    ],
)

export const itemReports = snakeCase.table(
    'item_reports',
    {
        ...reportBaseColumns(),
        catalogItemId: text()
            .notNull()
            .references(() => catalogItems.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
        nameError: boolean().default(false).notNull(),
        irrelevant: boolean().default(false).notNull(),
        other: boolean().default(false).notNull(),
    },
    (table) => [
        index('item_reports_catalog_item_id_index').on(table.catalogItemId),
        index('item_reports_reporter_id_index').on(table.reporterId),
        index('item_reports_state_created_idx').on(table.state, table.createdAt),
        fk('item_reports_reporter_id_fkey', table.reporterId, users.id),
    ],
)

export const setupReports = snakeCase.table(
    'setup_reports',
    {
        ...reportBaseColumns(),
        setupId: text().notNull(),
        ...spamReportReasonColumns(),
    },
    (table) => [
        index('setup_reports_setup_id_index').on(table.setupId),
        index('setup_reports_reporter_id_index').on(table.reporterId),
        index('setup_reports_state_created_idx').on(table.state, table.createdAt),
        fk('setup_reports_reporter_id_fkey', table.reporterId, users.id),
        fk('setup_reports_setup_id_fkey', table.setupId, setups.id),
    ],
)

export const userReports = snakeCase.table(
    'user_reports',
    {
        ...reportBaseColumns(),
        reporteeId: text().notNull(),
        ...spamReportReasonColumns(),
    },
    (table) => [
        index('user_reports_reporter_id_index').on(table.reporterId),
        index('user_reports_reportee_id_index').on(table.reporteeId),
        index('user_reports_state_created_idx').on(table.state, table.createdAt),
        fk('user_reports_reporter_id_fkey', table.reporterId, users.id),
        fk('user_reports_reportee_id_fkey', table.reporteeId, users.id),
    ],
)

export interface EmailAttachmentMetadata {
    filename: string | null
    size: number | null
    type: string
    disposition?: 'attachment' | 'inline' | null
    contentId?: string
}

export const auditLogs = snakeCase.table(
    'audit_logs',
    {
        id: identity(),
        createdAt: timestamp().default(now).notNull(),
        userId: text(),
        action: text({ enum: auditActionType }).notNull(),
        targetType: text({ enum: auditTargetType }).notNull(),
        targetId: text(),
        details: text(),
    },
    (table) => [
        index('audit_logs_created_at_index').on(table.createdAt),
        index('audit_logs_user_id_index').on(table.userId),
        index('audit_logs_action_index').on(table.action),
        index('audit_logs_target_type_index').on(table.targetType),
        index('audit_logs_target_id_index').on(table.targetId),
        fk('audit_logs_user_id_fkey', table.userId, users.id, 'set null'),
    ],
)

export const emails = snakeCase.table(
    'emails',
    {
        id: identity(),
        messageId: text().notNull(),
        subject: text(),
        fromAddress: text().notNull(),
        fromName: text(),
        envelopeFrom: text(),
        authResults: text(),
        toAddress: text().notNull(),
        snippet: text(),
        textBody: text(),
        htmlBody: text(),
        attachments: text({ mode: 'json' })
            .$type<EmailAttachmentMetadata[]>()
            .default(sql`'[]'`)
            .notNull(),
        rawSize: integer(),
        isRead: boolean().default(false).notNull(),
        isArchived: boolean().default(false).notNull(),
        receivedAt: timestamp().notNull(),
        ...timestamps(),
    },
    (table) => [
        uniqueIndex('emails_message_id_idx').on(table.messageId),
        index('emails_received_at_idx').on(table.receivedAt),
        index('emails_status_idx').on(table.isRead, table.isArchived),
    ],
)

export const integrationSyncStates = snakeCase.table('integration_sync_states', {
    key: text().primaryKey(),
    revision: integer().default(0).notNull(),
    updatedAt: timestamp().default(now).notNull(),
})
