import { and, eq, gte, lt } from 'drizzle-orm'
import { feedbacks, setupReports, userReports } from '~~/database/schema'

interface DiscordEmbed {
    title?: string
    description?: string
    timestamp?: string
    color?: number
    fields?: { name: string; value: string; inline: boolean }[]
    author?: { name: string; url?: string; icon_url?: string }
    footer?: { text: string }
}

const MAX_FEEDBACK_DETAIL_EMBEDS = 50
const MAX_EMBEDS_PER_MESSAGE = 10
const MAX_CHARS_PER_MESSAGE = 5_500
const MAX_REPORT_MESSAGES = 5

const truncate = (value: string, max: number) =>
    value.length > max ? `${value.slice(0, max - 1)}…` : value

const embedCharLength = (embed: DiscordEmbed): number =>
    (embed.title?.length ?? 0) +
    (embed.description?.length ?? 0) +
    (embed.footer?.text.length ?? 0) +
    (embed.author?.name.length ?? 0) +
    (embed.fields?.reduce((sum, f) => sum + f.name.length + f.value.length, 0) ?? 0)

export const chunkDiscordEmbeds = (
    embeds: DiscordEmbed[],
    maxEmbeds = MAX_EMBEDS_PER_MESSAGE,
    maxChars = MAX_CHARS_PER_MESSAGE,
    maxMessages = MAX_REPORT_MESSAGES,
): DiscordEmbed[][] => {
    const batches: DiscordEmbed[][] = []
    let current: DiscordEmbed[] = []
    let currentChars = 0

    for (const embed of embeds) {
        const chars = embedCharLength(embed)
        if (
            current.length > 0 &&
            (current.length >= maxEmbeds || currentChars + chars > maxChars)
        ) {
            batches.push(current)
            current = []
            currentChars = 0
        }
        current.push(embed)
        currentChars += chars
    }
    if (current.length) batches.push(current)
    return batches.slice(0, maxMessages)
}

export const runReportJob = async ({
    actorUserId = null,
}: {
    actorUserId?: string | null
} = {}) => {
    const db = useDB()
    const stage = getRuntimeStageConfig().production ? 'production' : 'development'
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
                    eq(feedbacks.isClosed, false),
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
                    eq(setupReports.isResolved, false),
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
                    eq(userReports.isResolved, false),
                    gte(userReports.createdAt, yesterday),
                    lt(userReports.createdAt, now),
                ),
            ),
        ),
        safeFetch(
            'feedback',
            db.query.feedbacks.findMany({
                where: { isClosed: { eq: false }, createdAt: range },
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
                where: { isResolved: { eq: false }, createdAt: range },
                orderBy: { createdAt: 'desc' },
                limit: MAX_FEEDBACK_DETAIL_EMBEDS,
            }),
        ),
        safeFetch(
            'user report',
            db.query.userReports.findMany({
                where: { isResolved: { eq: false }, createdAt: range },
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
        const fmt = (d: Date) => d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })
        const allEmbeds: DiscordEmbed[] = [
            {
                title: `Avatio Report [${stage}]`,
                color: 0xeeeeee,
                timestamp: now.toISOString(),
                fields,
                author: {
                    name: 'Avatio',
                    url: 'https://avatio.me',
                    icon_url: 'https://avatio.me/icon_outlined.png',
                },
                footer: { text: `Period: ${fmt(yesterday)} -> ${fmt(now)}` },
            },
            ...(feedbacksData ?? []).map((f) => ({
                description: truncate(f.comment, 450),
                timestamp: f.createdAt.toISOString(),
                color: 0xeeeeee,
                author: { name: truncate(f.fingerprint || 'unknown', 64) },
            })),
        ]
        const batches = chunkDiscordEmbeds(allEmbeds)
        try {
            for (const embeds of batches) {
                if (await sendAdminDiscordMessage({ embeds })) messagesSent = true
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
