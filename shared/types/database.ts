import { itemCategorySchema } from '@avatio/core/catalog'
import {
    setupComposeFormSchema,
    setupDraftContentSchema,
    setupDraftImageMetadataSchema,
    setupEntryShapekeysSchema,
    setupPointSchema,
    type SetupDraftContent,
} from '@avatio/core/setups'
import { z } from 'zod'

import { httpUrlSchema } from '../utils/url'
import type { CatalogPublisherView, SetupEntryView } from './catalog'

export { itemCategorySchema, setupComposeFormSchema, setupDraftContentSchema, setupPointSchema }
export type { SetupDraftContent }

export type ItemCategory = z.infer<typeof itemCategorySchema>
export type SetupEntryShapekey = z.infer<typeof setupEntryShapekeysSchema>
export type SetupImageMetadata = z.infer<typeof setupDraftImageMetadataSchema>
export type SetupPoint = z.infer<typeof setupPointSchema>

export type UserBadge =
    | 'developer'
    | 'contributor'
    | 'translator'
    | 'alpha_tester'
    | 'shop_owner'
    | 'publisher_owner'
    | 'patrol'
    | 'idea_man'

export interface User {
    id: string
    username: string
    createdAt?: Date
    name: string
    image: string | null
    bio?: string | null
    links?: string[] | null
    banned?: boolean | null
    banReason?: string | null
    banExpires?: Date | null
    badges?: { createdAt: Date; badge: UserBadge }[]
    publisherOwnerships?: {
        id: string
        method: string
        verifiedAt: Date
        publisherSource: CatalogPublisherView
    }[]
}

export interface SetupImage {
    id: string
    position: number
    objectKey: string
    width: number
    height: number
    themeColors?: string[] | null
    contentType?: string | null
    size?: number | null
    etag?: string | null
    url: string
}

export interface Setup {
    id: string
    createdAt: Date
    updatedAt: Date
    public: boolean
    name: string
    description?: string | null
    hidAt?: Date | null
    hidReason?: string | null
    user: User
    entries: SetupEntryView[]
    images?: SetupImage[]
    tags?: string[]
    coauthors?: { note?: string | null; user: User }[]
    points?: SetupPoint[]
    failedItemsCount?: number
}

export interface SetupDraft {
    id: string
    createdAt: Date
    updatedAt: Date
    setupId: string | null
    revision: number
    content: SetupDraftContent
}

export interface SetupDraftSummary {
    id: string
    createdAt: Date
    updatedAt: Date
    setupId: string | null
    revision: number
    name: string
    description: string
    itemCount: number
}

export interface Feedback {
    id: number
    createdAt: Date
    fingerprint: string
    contextPath: string | null
    comment: string
    isClosed: boolean
}

export const userSettingsUpdateSchema = z.object({
    showPrivateSetups: z.boolean().optional(),
    showNSFW: z.boolean().optional(),
})

export const usernameSchema = z
    .string()
    .min(3, 'ID は 3 文字以上必要です。')
    .max(64, 'ID は最大 64 文字です。')
    .regex(/^[a-zA-Z0-9_-]+$/, '使用できない文字が含まれています。')

export const usersUpdateSchema = z.object({
    username: usernameSchema.optional(),
    name: z
        .string()
        .min(1, 'ユーザー名は 1 文字以上必要です。')
        .max(100, 'ユーザー名は最大 100 文字です。')
        .optional(),
    image: httpUrlSchema.nullable().optional(),
    bio: z.string().max(300, 'bio は最大 300 文字です。').nullable().optional(),
    links: httpUrlSchema.array().max(8, 'リンクは最大 8 個です。').nullable().optional(),
})

const setupEntriesInsertSchema = z.object({
    id: z.string().min(1).optional(),
    itemId: z.string().min(1),
    category: itemCategorySchema.nullable().optional(),
    unsupported: z.boolean().default(false),
    note: z.string().max(300, 'ノートは最大 300 文字です。').nullable().optional(),
    shapekeys: setupEntryShapekeysSchema.array().max(64).optional(),
})

const setupNameSchema = z
    .string()
    .min(1, 'セットアップ名は 1 文字以上必要です。')
    .max(64, 'セットアップ名は最大 64 文字です。')
const setupDescriptionSchema = z.string().max(512, '説明文は最大 512 文字です。').nullable()
const setupItemsSchema = setupEntriesInsertSchema
    .array()
    .min(1, 'アイテムは1個以上必要です。')
    .max(MAX_ITEMS_PER_SETUP, `アイテムは最大 ${MAX_ITEMS_PER_SETUP} 個です。`)
const setupRelationsSchema = {
    tags: z
        .object({
            tag: z
                .string()
                .min(1, 'タグは 1 文字以上必要です。')
                .max(32, 'タグは最大 32 文字です。'),
        })
        .array()
        .max(8, 'タグは最大 8 個です。')
        .optional(),
    images: z.string().min(1).array().max(4, '画像は最大 4 個です。').optional(),
    imageMetadata: z.record(z.string(), setupDraftImageMetadataSchema).optional(),
    coauthors: z
        .object({
            userId: z.string(),
            note: z.string().max(140, 'ノートは最大 140 文字です。').nullable().optional(),
        })
        .array()
        .max(8, '共同作者は最大 8 人です。')
        .optional(),
    points: setupPointSchema.array().max(128).optional(),
} as const

export const setupsInsertSchema = z.object({
    public: z.boolean().default(true),
    name: setupNameSchema,
    description: setupDescriptionSchema.optional(),
    ...setupRelationsSchema,
    points: setupPointSchema.array().max(128).default([]),
    items: setupItemsSchema,
})

export const setupsUpdateSchema = z.object({
    public: z.boolean().optional(),
    name: setupNameSchema.optional(),
    description: setupDescriptionSchema.optional(),
    ...setupRelationsSchema,
    items: setupItemsSchema,
})

export const setupDraftsUpdateSchema = z.object({
    expectedRevision: z.number().int().min(0),
    setupId: z.string().nullable(),
    content: setupDraftContentSchema.extend({
        points: setupComposeFormSchema.shape.points.optional(),
    }),
})

export const feedbacksInsertSchema = z.object({
    comment: z
        .string()
        .min(1, 'コメントは 1 文字以上必要です。')
        .max(1000, 'コメントは最大 1000 文字です。'),
    contextPath: z.string().max(256, 'パスは最大 256 文字です。').nullable().optional(),
})

const reportCommentSchema = z
    .string()
    .max(1000, 'コメントは最大 1000 文字です。')
    .nullable()
    .optional()
const setupOrUserReportFields = {
    spam: z.boolean().default(false),
    hate: z.boolean().default(false),
    infringe: z.boolean().default(false),
    badImage: z.boolean().default(false),
    other: z.boolean().default(false),
    comment: reportCommentSchema,
} as const

export const itemReportsInsertSchema = z
    .object({
        itemId: z.string(),
        nameError: z.boolean().default(false),
        irrelevant: z.boolean().default(false),
        other: z.boolean().default(false),
        comment: reportCommentSchema,
    })
    .refine((data) => data.nameError || data.irrelevant || data.other)

export const setupReportsInsertSchema = z
    .object({ setupId: z.string(), ...setupOrUserReportFields })
    .refine((data) => data.spam || data.hate || data.infringe || data.badImage || data.other)

export const userReportsInsertSchema = z
    .object({ reporteeId: z.string(), ...setupOrUserReportFields })
    .refine((data) => data.spam || data.hate || data.infringe || data.badImage || data.other)

export const auditActionTypeSchema = z.enum([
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
])
export type AuditActionType = z.infer<typeof auditActionTypeSchema>

export const auditTargetTypeSchema = z.enum([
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
])
export const auditLogsInsertSchema = z.object({
    userId: z.string().nullable().optional(),
    action: auditActionTypeSchema,
    targetType: auditTargetTypeSchema,
    targetId: z.string().nullable().optional(),
    details: z.string().nullable().optional(),
})
export interface AuditLog {
    id: number
    createdAt: Date
    action: AuditActionType
    targetType: z.infer<typeof auditTargetTypeSchema>
    targetId: string | null
    details: string | null
    user: User | null
}

export interface EmailAttachmentMetadata {
    filename: string | null
    size: number | null
    type: string
    disposition?: 'attachment' | 'inline' | null
    contentId?: string
}
export interface Email {
    id: number
    messageId: string
    subject: string | null
    fromAddress: string
    fromName: string | null
    envelopeFrom?: string | null
    authResults?: string | null
    toAddress: string
    snippet: string | null
    isRead: boolean
    isArchived: boolean
    receivedAt: Date
}

const notificationTypeSchema = z.enum([
    'system_announcement',
    'user_badge_granted',
    'setup_coauthor_added',
    'user_role_changed',
    'user_banned',
    'user_unbanned',
    'user_followed',
    'setup_created',
])
export type NotificationType = z.infer<typeof notificationTypeSchema>
export interface NotificationPayload {
    user?: { username: string | null | undefined; name: string }
    setup?: { id: string; name: string }
    banExpiresIn?: number
    content?: string
    customTranslations?: Record<string, { title: string; message?: string; actionLabel?: string }>
}
export const notificationsInsertSchema = z.object({
    userId: z.string(),
    type: notificationTypeSchema,
    payload: z.unknown(),
    actionUrl: z.string().nullable().optional(),
    banner: z.boolean().default(false),
    dedupeKey: z.string().nullable().optional(),
})
export interface Notification {
    id: string
    createdAt: Date
    type: NotificationType
    readAt: Date | null
    payload: NotificationPayload
    actionUrl: string | null
    banner: boolean
}
