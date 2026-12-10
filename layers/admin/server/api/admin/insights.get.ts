import { z } from 'zod'

const log = logger('/api/admin/insights:GET')
const querySchema = z.object({ days: z.enum(['7', '30', '90']).default('30').transform(Number) })

const loadSection = async <T>(name: string, configured: boolean, load: () => Promise<T>) => {
    if (!configured) return { status: 'unconfigured' as const }
    try {
        return { status: 'ok' as const, data: await load() }
    } catch (error) {
        log.error(`Failed to load ${name} insights:`, error)
        return { status: 'error' as const }
    }
}

export default adminEventHandler(async ({ event }) => {
    applyNoStoreCache(event)
    const { days } = await validateQuery(querySchema)
    const to = new Date()
    const from = new Date(
        Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate() - days + 1),
    )
    const time = { from: from.toISOString(), to: to.toISOString() }
    const daily = { ...time, grain: 'day' as const }
    const insight = useInsight()
    const gscMetrics = ['clicks', 'impressions', 'ctr', 'averagePosition'] as const

    const [application, traffic, search] = await Promise.all([
        loadSection('application', true, () =>
            insight.metrics({ metrics: ['totalUsers', 'activeSetups'], time: daily }),
        ),
        loadSection('Cloudflare Web Analytics', isCloudflareInsightConfigured(event), async () => {
            const [totals, series, pages, countries, devices, referrers] = await Promise.all([
                insight.metrics({ metrics: ['pageViews', 'visits'], time }),
                insight.metrics({ metrics: ['pageViews', 'visits'], time: daily }),
                ...(['path', 'country', 'device', 'referer'] as const).map((dim) =>
                    insight.metrics({ metrics: ['pageViews'], dimensions: [dim], limit: 10, time }),
                ),
            ])
            return { totals, series, pages, countries, devices, referrers }
        }),
        loadSection('Google Search Console', isGoogleSearchConsoleConfigured(event), async () => {
            await getGoogleSearchConsoleAccessToken()
            const [totals, series, queries, pages] = await Promise.all([
                insight.metrics({ metrics: [...gscMetrics], time }),
                insight.metrics({ metrics: [...gscMetrics], time: daily }),
                ...(['query', 'page'] as const).map((dim) =>
                    insight.metrics({
                        metrics: ['clicks', 'impressions'],
                        dimensions: [dim],
                        limit: 10,
                        time,
                    }),
                ),
            ])
            return { totals, series, queries, pages }
        }),
    ])
    return { days, from: time.from, to: time.to, application, traffic, search }
})
