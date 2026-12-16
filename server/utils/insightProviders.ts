import { setups, users } from '@@/database/schema'
import { and, count, gte, isNull, lt, sql } from 'drizzle-orm'
import { defineProvider } from 'insight-ts'
import { cloudflareWebAnalytics } from 'insight-ts/cloudflare'
import { googleSearchConsole } from 'insight-ts/google-search-console'
import { defineMetricAdapter } from 'insight-ts/metrics'
import type { H3Event } from 'nitro/h3'

const DAY_MS = 86_400_000

export const cumulativeDailySeries = (
    baseline: number,
    counts: readonly { count: number; day: string }[],
    from: Date,
    to: Date,
) => {
    const byDay = new Map(counts.map((r) => [r.day, r.count]))
    const points = [{ time: from.toISOString(), value: baseline }]
    let value = baseline
    for (
        let day = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
        day < to.getTime();
        day += DAY_MS
    ) {
        value += byDay.get(new Date(day).toISOString().slice(0, 10)) ?? 0
        points.push({
            time: new Date(Math.min(day + DAY_MS - 1, to.getTime() - 1)).toISOString(),
            value,
        })
    }
    return points
}

const applicationMetrics = defineMetricAdapter({
    metrics: {
        totalUsers: { aggregation: 'non-additive', unit: '{user}' },
        activeSetups: { aggregation: 'non-additive', unit: '{setup}' },
    },
    execute: async (query) => {
        const db = useDB()
        const from = new Date(query.time.from)
        const to = new Date(query.time.to)
        const userDay = sql<string>`date(${users.createdAt} / 1000, 'unixepoch')`
        const setupDay = sql<string>`date(${setups.createdAt} / 1000, 'unixepoch')`
        const [userBase, userCounts, setupBase, setupCounts] = await Promise.all([
            db.select({ count: count() }).from(users).where(lt(users.createdAt, from)),
            db
                .select({ count: count(), day: userDay })
                .from(users)
                .where(and(gte(users.createdAt, from), lt(users.createdAt, to)))
                .groupBy(userDay),
            db
                .select({ count: count() })
                .from(setups)
                .where(and(lt(setups.createdAt, from), isNull(setups.hidAt))),
            db
                .select({ count: count(), day: setupDay })
                .from(setups)
                .where(
                    and(
                        gte(setups.createdAt, from),
                        lt(setups.createdAt, to),
                        isNull(setups.hidAt),
                    ),
                )
                .groupBy(setupDay),
        ])
        const series = {
            totalUsers: cumulativeDailySeries(userBase[0]?.count ?? 0, userCounts, from, to),
            activeSetups: cumulativeDailySeries(setupBase[0]?.count ?? 0, setupCounts, from, to),
        }
        const metrics = query.metrics as (keyof typeof series)[]
        return {
            meta: { temporal: { bucketTimezone: 'UTC', grain: 'day', sourceTimezone: 'UTC' } },
            points: series.totalUsers.map((p, i) => ({
                time: p.time,
                values: Object.fromEntries(metrics.map((m) => [m, series[m][i]?.value ?? null])),
            })),
            values: Object.fromEntries(metrics.map((m) => [m, series[m].at(-1)?.value ?? 0])),
        }
    },
})

export const applicationInsightProvider = defineProvider({
    id: 'avatio',
    adapters: { application: applicationMetrics },
})

let googleAccessToken = ''
let googleAccessTokenExpiresAt = 0

export const getGoogleSearchConsoleAccessToken = async () => {
    if (googleAccessToken && Date.now() < googleAccessTokenExpiresAt - 60_000)
        return googleAccessToken
    const client_id = getRuntimeEnvString('GOOGLE_SEARCH_CONSOLE_CLIENT_ID')
    const client_secret = getRuntimeEnvString('GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET')
    const refresh_token = getRuntimeEnvString('GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN')
    if (!client_id || !client_secret || !refresh_token)
        throw new Error('Google Search Console credentials are not configured')

    const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({
            client_id,
            client_secret,
            grant_type: 'refresh_token',
            refresh_token,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
    })
    const payload: unknown = await response.json()
    const data =
        typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {}
    const token = typeof data.access_token === 'string' ? data.access_token : undefined
    if (!response.ok || !token)
        throw new Error(`Google OAuth token refresh failed (${response.status})`)
    googleAccessToken = token
    googleAccessTokenExpiresAt =
        Date.now() + (typeof data.expires_in === 'number' ? data.expires_in : 3600) * 1000
    return token
}

export const googleSearchConsoleProvider = googleSearchConsole({
    property: 'sc-domain:avatio.me',
    auth: { getAccessToken: getGoogleSearchConsoleAccessToken },
})

export const createCloudflareWebAnalyticsProvider = () =>
    cloudflareWebAnalytics({
        accountId: getRuntimeEnvString('CLOUDFLARE_ANALYTICS_ACCOUNT_ID') ?? '',
        apiToken: getRuntimeEnvString('CLOUDFLARE_ANALYTICS_READ_TOKEN') ?? '',
        host: getRuntimeEnvString('CLOUDFLARE_ANALYTICS_HOST') || undefined,
        siteTag: getRuntimeEnvString('CLOUDFLARE_ANALYTICS_SITE_TAG') ?? '',
    })

const hasEnvs = (event: H3Event, keys: Parameters<typeof getRuntimeEnvString>[0][]) =>
    keys.every((k) => Boolean(getRuntimeEnvString(k, event)))
export const isGoogleSearchConsoleConfigured = (event: H3Event) =>
    getRuntimeStageConfig(event).features.searchConsole &&
    hasEnvs(event, [
        'GOOGLE_SEARCH_CONSOLE_CLIENT_ID',
        'GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET',
        'GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN',
    ])
export const isCloudflareInsightConfigured = (event: H3Event) =>
    getRuntimeStageConfig(event).features.analytics &&
    hasEnvs(event, [
        'CLOUDFLARE_ANALYTICS_ACCOUNT_ID',
        'CLOUDFLARE_ANALYTICS_READ_TOKEN',
        'CLOUDFLARE_ANALYTICS_SITE_TAG',
    ])
