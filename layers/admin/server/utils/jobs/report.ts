export const runReportJob = async () => {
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

    const [feedbacksData, setupReportsData, userReportsData] = await Promise.all([
        safeFetch(
            'feedback',
            db.query.feedbacks.findMany({
                where: { isClosed: { eq: false }, createdAt: range },
                orderBy: { createdAt: 'desc' },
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
            }),
        ),
        safeFetch(
            'user report',
            db.query.userReports.findMany({
                where: { isResolved: { eq: false }, createdAt: range },
                orderBy: { createdAt: 'desc' },
            }),
        ),
    ])

    const fields: { name: string; value: string; inline: false }[] = []
    const addSummary = (name: string, label: string, plural: string, data: unknown[] | null) => {
        if (data === null)
            fields.push({ name, value: `Failed to fetch ${label} data`, inline: false })
        else if (data.length)
            fields.push({ name, value: `Submitted ${plural}: **${data.length}**`, inline: false })
    }
    addSummary('Feedback', 'feedback', 'feedback', feedbacksData)
    addSummary('Setup Reports', 'setup report', 'setup reports', setupReportsData)
    addSummary('User Reports', 'user report', 'user reports', userReportsData)

    if (fields.length > 0) {
        const fmt = (d: Date) => d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })
        try {
            await sendAdminDiscordMessage({
                embeds: [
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
                        description: f.comment,
                        timestamp: f.createdAt.toISOString(),
                        color: 0xeeeeee,
                        author: { name: f.fingerprint },
                    })),
                ],
            })
        } catch (error) {
            throw serverError.internalServerError({
                log: {
                    tag: '/api/admin/job/report',
                    message: `Failed to send report to Discord: ${error instanceof Error ? error.message : String(error)}`,
                },
            })
        }
    }

    return {
        success: true,
        data: {
            feedback: { data: feedbacksData, error: feedbacksData === null },
            report: {
                setup: { data: setupReportsData, error: setupReportsData === null },
                user: { data: userReportsData, error: userReportsData === null },
            },
        },
        messagesSent: fields.length > 0,
    }
}
