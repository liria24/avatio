import type { OidcTokenBinding } from '@cloudflare/workers-types'
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm'
import type { H3Event } from 'nitro/h3'
import { accounts, integrationSyncStates, users } from '~~/database/schema'

export const LIRIA_BOTS_BASE_URL = 'https://discord.liria.me'
export const LIRIA_ADMIN_LEASE_TTL_SECONDS = 86_400
export const LIRIA_DISCORD_ADMINS_SYNC_KEY = 'liria_discord_admins'

const MAX_REQUEST_BODY_BYTES = 64 * 1024
const MAX_TITLE_RUNES = 256
const MAX_BODY_RUNES = 4_000
const MAX_FIELDS = 25
const MAX_FIELD_NAME_RUNES = 256
const MAX_FIELD_VALUE_RUNES = 1_024
const REQUEST_TIMEOUT_MS = 10_000
const TOPIC_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/
const DISCORD_SNOWFLAKE_PATTERN = /^\d{17,20}$/

const textEncoder = new TextEncoder()

type LiriaNotificationSeverity = 'info' | 'success' | 'warning' | 'error' | 'critical'

export interface LiriaNotificationField {
    name: string
    value: string
    inline: boolean
}

export interface LiriaNotificationPayload {
    topic: string
    severity?: LiriaNotificationSeverity
    title: string
    body?: string
    url?: string
    fields?: LiriaNotificationField[]
    timestamp?: string
}

interface LiriaServiceAdmin {
    discord_user_id: string
    display_name: string
}

interface LiriaSyncAdminsPayload {
    revision: number
    lease_ttl_seconds: number
    admins: LiriaServiceAdmin[]
}

interface LiriaSyncAdminsResponse {
    status: string
    applied: boolean
    service_id: string
    current_revision: number
    active_count: number
}

export interface DiscordAdminRecord {
    userId: string
    username: string
    name: string
    discordUserId: string
}

export type DiscordAdminSyncResult =
    | {
          synced: true
          revision: number
          activeCount: number
          response: LiriaSyncAdminsResponse
      }
    | {
          synced: false
          reason: 'disabled' | 'missing_oidc_binding'
      }

export const truncateRunes = (value: string, maxRunes: number): string => {
    if (maxRunes <= 0) return ''
    const runes = Array.from(value)
    if (runes.length <= maxRunes) return value
    if (maxRunes === 1) return '…'
    return `${runes.slice(0, maxRunes - 1).join('')}…`
}

const normalizeHttpUrl = (value: string | undefined): string | undefined => {
    if (!value) return undefined
    try {
        const parsed = new URL(value)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
            ? parsed.toString()
            : undefined
    } catch {
        return undefined
    }
}

export const normalizeNotificationPayload = (
    payload: LiriaNotificationPayload,
): LiriaNotificationPayload => {
    const topic = payload.topic.trim()
    if (!TOPIC_PATTERN.test(topic)) throw new Error(`Invalid notification topic: ${payload.topic}`)

    const title = truncateRunes(payload.title.trim(), MAX_TITLE_RUNES)
    if (!title) throw new Error('Notification title must not be empty.')

    const normalized: LiriaNotificationPayload = {
        topic,
        severity: payload.severity ?? 'info',
        title,
        timestamp: payload.timestamp ?? new Date().toISOString(),
    }

    if (payload.body !== undefined) {
        const body = truncateRunes(payload.body, MAX_BODY_RUNES)
        if (body) normalized.body = body
    }

    const url = normalizeHttpUrl(payload.url)
    if (url) normalized.url = url

    if (payload.fields?.length) {
        const fields = payload.fields
            .filter((field) => field.name.trim() && field.value.trim())
            .slice(0, MAX_FIELDS)
            .map((field) => ({
                name: truncateRunes(field.name.trim(), MAX_FIELD_NAME_RUNES),
                value: truncateRunes(field.value.trim(), MAX_FIELD_VALUE_RUNES),
                inline: Boolean(field.inline),
            }))
        if (fields.length) normalized.fields = fields
    }

    const byteLength = () => textEncoder.encode(JSON.stringify(normalized)).byteLength
    if (byteLength() > MAX_REQUEST_BODY_BYTES && normalized.body) {
        let runes = Array.from(normalized.body)
        while (runes.length > 0 && byteLength() > MAX_REQUEST_BODY_BYTES) {
            const nextLength = Math.max(0, Math.floor(runes.length * 0.7) - 1)
            if (nextLength === 0) {
                delete normalized.body
                break
            }
            runes = runes.slice(0, nextLength)
            normalized.body = `${runes.join('')}…`
        }
    }
    while (normalized.fields?.length && byteLength() > MAX_REQUEST_BODY_BYTES) {
        normalized.fields.pop()
        if (!normalized.fields.length) delete normalized.fields
    }
    if (byteLength() > MAX_REQUEST_BODY_BYTES)
        throw new Error('Notification payload exceeds maximum 64 KiB body size.')

    return normalized
}

const getLiriaOidcBinding = (event?: H3Event): OidcTokenBinding | null => {
    const binding = getRuntimeEnv(event).LIRIA_OIDC
    return binding && typeof binding.getToken === 'function' ? binding : null
}

export const isDiscordNotificationsEnabled = (event?: H3Event): boolean =>
    !import.meta.dev &&
    getRuntimeStageConfig(event).features.discord &&
    Boolean(getLiriaOidcBinding(event))

export const isDiscordOAuthConfigured = (event?: H3Event): boolean =>
    Boolean(
        getRuntimeEnvString('DISCORD_CLIENT_ID', event) &&
        getRuntimeEnvString('DISCORD_CLIENT_SECRET', event),
    )

const selectActiveDiscordAdminsQuery = (db: AppDatabase) =>
    db
        .select({
            userId: users.id,
            username: users.username,
            name: users.name,
            discordUserId: accounts.providerAccountId,
        })
        .from(users)
        .innerJoin(accounts, eq(accounts.userId, users.id))
        .where(
            and(
                eq(accounts.providerId, 'discord'),
                eq(users.role, 'admin'),
                or(isNull(users.banned), eq(users.banned, false)),
            ),
        )
        .orderBy(asc(users.id))

const filterActiveDiscordAdmins = (rows: DiscordAdminRecord[]): DiscordAdminRecord[] => {
    const seen = new Set<string>()
    const result: DiscordAdminRecord[] = []
    for (const row of rows) {
        if (!DISCORD_SNOWFLAKE_PATTERN.test(row.discordUserId) || seen.has(row.discordUserId))
            continue
        seen.add(row.discordUserId)
        result.push(row)
    }
    return result
}

export const listActiveDiscordAdmins = async (db: AppDatabase): Promise<DiscordAdminRecord[]> =>
    filterActiveDiscordAdmins(await selectActiveDiscordAdminsQuery(db))

export const sendLiriaNotification = async (
    payload: LiriaNotificationPayload,
    options?: { event?: H3Event },
): Promise<boolean> => {
    if (import.meta.dev || !getRuntimeStageConfig(options?.event).features.discord) return false
    const oidc = getLiriaOidcBinding(options?.event)
    if (!oidc) return false

    const body = JSON.stringify(normalizeNotificationPayload(payload))
    const token = await oidc.getToken()
    const response = await fetch(`${LIRIA_BOTS_BASE_URL}/v1/notify`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'content-type': 'application/json',
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'error',
    })
    if (!response.ok) throw new Error(`Liria notification failed with status ${response.status}`)
    return true
}

export const syncDiscordAdmins = async (options?: {
    db?: AppDatabase
    event?: H3Event
    leaseTtlSeconds?: number
}): Promise<DiscordAdminSyncResult> => {
    if (import.meta.dev || !getRuntimeStageConfig(options?.event).features.discord)
        return { synced: false, reason: 'disabled' }
    const oidc = getLiriaOidcBinding(options?.event)
    if (!oidc) return { synced: false, reason: 'missing_oidc_binding' }

    const db = options?.db ?? useDB()
    const now = new Date()
    const [revisionRows, adminRows] = await db.batch([
        db
            .insert(integrationSyncStates)
            .values({ key: LIRIA_DISCORD_ADMINS_SYNC_KEY, revision: 1, updatedAt: now })
            .onConflictDoUpdate({
                target: integrationSyncStates.key,
                set: {
                    revision: sql`${integrationSyncStates.revision} + 1`,
                    updatedAt: now,
                },
            })
            .returning({ revision: integrationSyncStates.revision }),
        selectActiveDiscordAdminsQuery(db),
    ])

    const revision = revisionRows[0]?.revision
    if (!revision || revision <= 0)
        throw new Error('Failed to allocate Discord admin sync revision.')

    const activeAdmins = filterActiveDiscordAdmins(adminRows)
    const admins: LiriaServiceAdmin[] = activeAdmins.map((row) => ({
        discord_user_id: row.discordUserId,
        display_name: (row.name || row.username || 'Admin').trim(),
    }))

    const requestBody: LiriaSyncAdminsPayload = {
        revision,
        lease_ttl_seconds: options?.leaseTtlSeconds ?? LIRIA_ADMIN_LEASE_TTL_SECONDS,
        admins,
    }
    const serialized = JSON.stringify(requestBody)
    if (textEncoder.encode(serialized).byteLength > MAX_REQUEST_BODY_BYTES)
        throw new Error('Discord admin sync payload exceeds maximum 64 KiB body size.')

    const token = await oidc.getToken()
    const response = await fetch(`${LIRIA_BOTS_BASE_URL}/v1/service/admins`, {
        method: 'PUT',
        headers: {
            Authorization: `Bearer ${token}`,
            'content-type': 'application/json',
        },
        body: serialized,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'error',
    })
    if (!response.ok) throw new Error(`Liria admin sync failed with status ${response.status}`)

    const parsed = (await response.json()) as LiriaSyncAdminsResponse
    return {
        synced: true,
        revision,
        activeCount: admins.length,
        response: parsed,
    }
}

export const syncDiscordAdminsSafe = async (options?: {
    db?: AppDatabase
    event?: H3Event
}): Promise<DiscordAdminSyncResult | null> => {
    try {
        return await syncDiscordAdmins(options)
    } catch (error) {
        logger('discord:admin-sync').error('Failed to sync Discord admins:', error)
        return null
    }
}
