import { and, eq, gte, lt } from 'drizzle-orm'
import { feedbacks, setupReports, userReports } from '~~/database/schema'

const MAX_FEEDBACK_DETAIL_EMBEDS = 50
const MAX_REPORT_MESSAGES = 5
const MAX_REPORT_BODY_RUNES = 3_500
const MAX_FEEDBACK_COMMENT_RUNES = 450

export const buildReportNotifications = ({
    stage,
    siteUrl,
    now,
    yesterday,
    fields,
    feedbacksData,
    hasFetchError,
}: {
    stage: string
    siteUrl: string
    now: Date
    yesterday: Date
    fields: LiriaNotificationField[]
    feedbacksData: { fingerprint: string | null; comment: string }[] | null
    hasFetchError: boolean
}): LiriaNotificationPayload[] => {
    const fmt = (d: Date) => d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })
    const allFields: LiriaNotificationField[] = [
        ...fields,
        { name: 'Period', value: `${fmt(yesterday)} -> ${fmt(now)}`, inline: false },
    ]
    const severity = hasFetchError ? 'warning' : 'info'
    const baseTitle = `Avatio Daily Report [${stage}]`
    const timestamp = now.toISOString()
    const url = `${siteUrl}/admin/feedbacks`

    const feedbackLines = (feedbacksData ?? []).map(
        (f) =>
            `- [${truncateRunes(f.fingerprint || 'unknown', 64)}] ${truncateRunes(f.comment, MAX_FEEDBACK_COMMENT_RUNES).replace(/\s+/g, ' ')}`,
    )
    if (!feedbackLines.length) {
        return [
            {
                topic: 'report',
                severity,
                title: baseTitle,
                url,
                fields: allFields,
                timestamp,
            },
        ]
    }

    const bodyChunks: string[] = []
    let currentLines: string[] = []
    let currentRunes = 0
    for (const line of feedbackLines) {
        const lineRunes = Array.from(line).length
        const nextRunes = currentRunes + (currentLines.length ? 1 : 0) + lineRunes
        if (currentLines.length > 0 && nextRunes > MAX_REPORT_BODY_RUNES) {
            bodyChunks.push(currentLines.join('\n'))
            currentLines = []
            currentRunes = 0
        }
        currentLines.push(line)
        currentRunes += (currentLines.length > 1 ? 1 : 0) + lineRunes
    }
    if (currentLines.length) bodyChunks.push(currentLines.join('\n'))

    const limitedChunks = bodyChunks.slice(0, MAX_REPORT_MESSAGES)
    return limitedChunks.map((body, index) => ({
        topic: 'report',
        severity,
        title:
            limitedChunks.length > 1
                ? `${baseTitle} (${index + 1}/${limitedChunks.length})`
                : baseTitle,
        body,
        url,
        ...(index === 0 ? { fields: allFields } : {}),
        timestamp,
    }))
}

export const runReportJob = async ({
    actorUserId = null,
}: {
    actorUserId?: string | null
} = {}) => {
    const db = useDB()
    const stageConfig = getRuntimeStageConfig()
    const stage = stageConfig.production ? 'production' : 'development'
    const reportLog = logger('/api/admin/job/report')
    const now = new Date()
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const range = { gte: yesterday, lt: now }
    const safeFetch = <T>(label: string, run: Promise<T>) =>
        run.catch((error) => {
            reportLog.error(`Failed to fetch ${label} data:`, error)
            return null
        })

    const [
        feedbackCount,
        setupReportCount,
        userReportCount,
        feedbacksData,
        setupReportsData,
        userReportsData,
    ] = await Promise.all([
        safeFetch(
            'feedback count',
            db.$count(
                feedbacks,
                and(
                    eq(feedbacks.state, 'open'),
                    gte(feedbacks.createdAt, yesterday),
                    lt(feedbacks.createdAt, now),
                ),
            ),
        ),
        safeFetch(
            'setup report count',
            db.$count(
                setupReports,
                and(
                    eq(setupReports.state, 'open'),
                    gte(setupReports.createdAt, yesterday),
                    lt(setupReports.createdAt, now),
                ),
            ),
        ),
        safeFetch(
            'user report count',
            db.$count(
                userReports,
                and(
                    eq(userReports.state, 'open'),
                    gte(userReports.createdAt, yesterday),
                    lt(userReports.createdAt, now),
                ),
            ),
        ),
        safeFetch(
            'feedback',
            db.query.feedbacks.findMany({
                where: { state: { eq: 'open' }, createdAt: range },
                orderBy: { createdAt: 'desc' },
                limit: MAX_FEEDBACK_DETAIL_EMBEDS,
                columns: {
                    id: true,
                    createdAt: true,
                    fingerprint: true,
                    contextPath: true,
                    comment: true,
                },
            }),
        ),
        safeFetch(
            'setup report',
            db.query.setupReports.findMany({
                where: { state: { eq: 'open' }, createdAt: range },
                orderBy: { createdAt: 'desc' },
                limit: MAX_FEEDBACK_DETAIL_EMBEDS,
            }),
        ),
        safeFetch(
            'user report',
            db.query.userReports.findMany({
                where: { state: { eq: 'open' }, createdAt: range },
                orderBy: { createdAt: 'desc' },
                limit: MAX_FEEDBACK_DETAIL_EMBEDS,
            }),
        ),
    ])

    const fields: { name: string; value: string; inline: false }[] = []
    const addSummary = (
        name: string,
        label: string,
        plural: string,
        count: number | null,
        data: unknown[] | null,
    ) => {
        const resolvedCount = count ?? data?.length ?? null
        if (resolvedCount === null)
            fields.push({ name, value: `Failed to fetch ${label} data`, inline: false })
        else if (resolvedCount > 0)
            fields.push({
                name,
                value: `Submitted ${plural}: **${resolvedCount}**`,
                inline: false,
            })
    }
    addSummary('Feedback', 'feedback', 'feedback', feedbackCount, feedbacksData)
    addSummary('Setup Reports', 'setup report', 'setup reports', setupReportCount, setupReportsData)
    addSummary('User Reports', 'user report', 'user reports', userReportCount, userReportsData)

    let messagesSent = false
    if (fields.length > 0) {
        const hasFetchError = [
            feedbackCount,
            setupReportCount,
            userReportCount,
            feedbacksData,
            setupReportsData,
            userReportsData,
        ].some((value) => value === null)
        const notifications = buildReportNotifications({
            stage,
            siteUrl: stageConfig.siteUrl,
            now,
            yesterday,
            fields,
            feedbacksData,
            hasFetchError,
        })
        try {
            for (const notification of notifications) {
                if (await sendLiriaNotification(notification)) messagesSent = true
            }
        } catch (error) {
            throw serverError.internalServerError({
                log: {
                    tag: '/api/admin/job/report',
                    message: `Failed to send report to Discord: ${error instanceof Error ? error.message : String(error)}`,
                },
            })
        }
    }

    await createAuditLog(db, {
        userId: actorUserId,
        action: 'report_job_run',
        targetType: 'report',
        details: JSON.stringify({
            feedbackCount,
            setupReportCount,
            userReportCount,
            messagesSent,
        }),
    })

    return {
        success: true,
        data: {
            feedback: { data: feedbacksData, error: feedbacksData === null },
            report: {
                setup: { data: setupReportsData, error: setupReportsData === null },
                user: { data: userReportsData, error: userReportsData === null },
            },
        },
        messagesSent,
    }
}
