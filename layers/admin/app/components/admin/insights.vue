<script lang="ts" setup>
interface MetricQuality {
    approximate?: boolean
    partial?: boolean
    warnings?: readonly { message: string }[]
}
interface MetricResult {
    aggregate?: Record<string, number | null>
    rows?: readonly {
        time?: string
        dimensions?: Record<string, string | number | boolean | null>
        values: Record<string, number | null>
    }[]
    meta?: { quality?: MetricQuality }
}
type InsightSection<T> =
    | { status: 'ok'; data: T }
    | { status: 'unconfigured' }
    | { status: 'error' }
interface AdminInsightsResponse {
    application: InsightSection<MetricResult>
    traffic: InsightSection<
        Record<'totals' | 'series' | 'pages' | 'countries' | 'devices' | 'referrers', MetricResult>
    >
    search: InsightSection<Record<'totals' | 'series' | 'queries' | 'pages', MetricResult>>
}

const ranges = [7, 30, 90] as const
const days = ref<(typeof ranges)[number]>(30)
const { data, error, refresh, status } = await useFetch<AdminInsightsResponse>(
    '/api/admin/insights',
    { query: { days } },
)

const fmt = (v: number | null | undefined, opts?: Intl.NumberFormatOptions) =>
    v == null ? '—' : new Intl.NumberFormat(undefined, opts).format(v)
const spark = (result: MetricResult, key: string, w = 320, h = 72) => {
    const vals = (result.rows ?? []).map((r) => r.values[key] ?? 0)
    if (vals.length < 2) return null
    const min = Math.min(...vals),
        span = Math.max(...vals) - min || 1
    const line = `M${vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 6 - ((v - min) / span) * (h - 12)).toFixed(1)}`).join(' L')}`
    return { viewBox: `0 0 ${w} ${h}`, line, area: `${line} L${w},${h} L0,${h} Z` }
}
const qualityText = (q?: MetricQuality) =>
    [
        q?.approximate && 'Approximate',
        q?.partial && 'Partial',
        ...(q?.warnings ?? []).map((w) => w.message),
    ]
        .filter(Boolean)
        .join(' · ')

const appCards = [
    { key: 'totalUsers', label: 'Total Users', to: '/admin/users' },
    { key: 'activeSetups', label: 'Active Setups', to: '/admin/setups' },
] as const
const trafficTotals = [
    { key: 'pageViews', label: 'Page Views' },
    { key: 'visits', label: 'Visits' },
] as const
const trafficBreakdowns = [
    { key: 'pages', title: 'Top Pages', dim: 'path' },
    { key: 'countries', title: 'Top Countries', dim: 'country' },
    { key: 'devices', title: 'Top Devices', dim: 'device' },
    { key: 'referrers', title: 'Top Referrers', dim: 'referer' },
] as const
const searchMetrics = [
    { key: 'clicks', label: 'Clicks', title: 'Daily Clicks', format: fmt },
    { key: 'impressions', label: 'Impressions', title: 'Daily Impressions', format: fmt },
    {
        key: 'ctr',
        label: 'CTR',
        title: 'Daily CTR',
        format: (v: number | null | undefined) =>
            fmt(v, { style: 'percent', maximumFractionDigits: 1 }),
    },
    {
        key: 'averagePosition',
        label: 'Average Position',
        title: 'Daily Average Position',
        format: (v: number | null | undefined) => fmt(v, { maximumFractionDigits: 1 }),
    },
] as const
const searchBreakdowns = [
    { key: 'queries', title: 'Top Queries', dim: 'query' },
    { key: 'pages', title: 'Top Pages', dim: 'page' },
] as const

const UProgress = resolveComponent('UProgress')
const Sparkline = (p: { path: ReturnType<typeof spark>; class?: string }) =>
    p.path
        ? h(
              'svg',
              {
                  viewBox: p.path.viewBox,
                  preserveAspectRatio: 'none',
                  class: ['text-primary w-full', p.class],
                  'aria-hidden': 'true',
              },
              [
                  h('path', { d: p.path.area, fill: 'currentColor', 'fill-opacity': '0.12' }),
                  h('path', {
                      d: p.path.line,
                      fill: 'none',
                      stroke: 'currentColor',
                      'stroke-width': '2',
                  }),
              ],
          )
        : null
const BarList = (p: { result: MetricResult; dim: string; metric: string }) => {
    const items = (p.result.rows ?? []).map((r) => ({
        label: String(r.dimensions?.[p.dim] ?? '(unknown)'),
        value: r.values[p.metric] ?? 0,
    }))
    const max = Math.max(1, ...items.map((i) => i.value))
    return h(
        'ul',
        { class: 'flex flex-col gap-2' },
        items.map((r) =>
            h('li', { key: r.label, class: 'flex flex-col gap-1' }, [
                h('div', { class: 'flex justify-between gap-2 text-xs' }, [
                    h('span', { class: 'truncate' }, r.label),
                    h('span', { class: 'text-muted font-mono' }, fmt(r.value)),
                ]),
                h(UProgress, { modelValue: Math.round((r.value / max) * 100), size: 'xs' }),
            ]),
        ),
    )
}
</script>

<template>
    <div class="flex flex-col gap-8">
        <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-toned font-mono leading-none font-bold">Insights</h2>
            <div class="ml-auto flex gap-1" role="group" aria-label="Insight date range">
                <UButton
                    v-for="r in ranges"
                    :key="r"
                    :label="`${r} days`"
                    :variant="days === r ? 'soft' : 'ghost'"
                    color="neutral"
                    size="sm"
                    :disabled="status === 'pending'"
                    @click="days = r"
                />
            </div>
        </div>
        <UAlert
            v-if="error"
            color="error"
            title="Insights could not be loaded"
            description="The admin API request failed."
            :actions="[{ label: 'Retry', onClick: () => refresh() }]"
        />
        <template v-if="data">
            <section class="flex flex-col gap-4">
                <h3 class="text-toned font-mono leading-none font-bold">Application</h3>
                <UAlert
                    v-if="data.application.status === 'error'"
                    color="error"
                    title="Application insights are unavailable"
                    description="Other providers can still be viewed."
                />
                <UPageGrid
                    v-else-if="data.application.status === 'ok'"
                    class="gap-2 sm:gap-4 lg:grid-cols-2"
                >
                    <UPageCard
                        v-for="c in appCards"
                        :key="c.key"
                        :to="c.to"
                        variant="subtle"
                        class="rounded-lg"
                    >
                        <p class="text-muted text-xs font-medium">{{ c.label }}</p>
                        <p class="font-mono text-2xl font-bold">
                            {{ fmt(data.application.data.aggregate?.[c.key]) }}
                        </p>
                        <Sparkline :path="spark(data.application.data, c.key)" class="mt-3 h-16" />
                    </UPageCard>
                </UPageGrid>
            </section>
            <section class="flex flex-col gap-4">
                <h3 class="text-toned font-mono leading-none font-bold">
                    Cloudflare Web Analytics
                </h3>
                <UAlert
                    v-if="data.traffic.status !== 'ok'"
                    :color="data.traffic.status === 'error' ? 'error' : 'neutral'"
                    :title="`Cloudflare Web Analytics is ${data.traffic.status === 'error' ? 'unavailable' : 'not configured'}`"
                    :description="
                        data.traffic.status === 'error'
                            ? 'Application and Search Console insights are unaffected.'
                            : 'Add the optional read token to enable this section.'
                    "
                />
                <template v-else>
                    <UPageGrid class="gap-2 sm:gap-4 lg:grid-cols-2">
                        <UPageCard
                            v-for="item in trafficTotals"
                            :key="item.key"
                            variant="subtle"
                            class="rounded-lg"
                        >
                            <p class="text-muted text-xs font-medium">{{ item.label }}</p>
                            <p class="font-mono text-2xl font-bold">
                                {{ fmt(data.traffic.data.totals.aggregate?.[item.key]) }}
                            </p>
                        </UPageCard>
                    </UPageGrid>
                    <UPageCard title="Daily Traffic" variant="subtle" class="rounded-lg">
                        <Sparkline
                            :path="spark(data.traffic.data.series, 'pageViews', 640, 160)"
                            class="h-40"
                        />
                        <p
                            v-if="qualityText(data.traffic.data.series.meta?.quality)"
                            class="text-muted mt-2 text-xs"
                        >
                            {{ qualityText(data.traffic.data.series.meta?.quality) }}
                        </p>
                    </UPageCard>
                    <UPageGrid class="gap-2 sm:gap-4 lg:grid-cols-2">
                        <UPageCard
                            v-for="b in trafficBreakdowns"
                            :key="b.key"
                            :title="b.title"
                            variant="subtle"
                            class="rounded-lg"
                        >
                            <BarList
                                :result="data.traffic.data[b.key]"
                                :dim="b.dim"
                                metric="pageViews"
                            />
                        </UPageCard>
                    </UPageGrid>
                </template>
            </section>
            <section class="flex flex-col gap-4">
                <h3 class="text-toned font-mono leading-none font-bold">Google Search Console</h3>
                <UAlert
                    v-if="data.search.status !== 'ok'"
                    :color="data.search.status === 'error' ? 'error' : 'neutral'"
                    :title="`Google Search Console is ${data.search.status === 'error' ? 'unavailable' : 'not configured'}`"
                    :description="
                        data.search.status === 'error'
                            ? 'Application and Cloudflare insights are unaffected.'
                            : 'Add the optional OAuth credentials to enable this section.'
                    "
                />
                <template v-else>
                    <UPageGrid class="gap-2 sm:gap-4 lg:grid-cols-4">
                        <UPageCard
                            v-for="m in searchMetrics"
                            :key="m.key"
                            variant="subtle"
                            class="rounded-lg"
                        >
                            <p class="text-muted text-xs font-medium">{{ m.label }}</p>
                            <p class="font-mono text-2xl font-bold">
                                {{ m.format(data.search.data.totals.aggregate?.[m.key]) }}
                            </p>
                        </UPageCard>
                    </UPageGrid>
                    <UPageGrid class="gap-2 sm:gap-4 lg:grid-cols-2">
                        <UPageCard
                            v-for="m in searchMetrics"
                            :key="m.key"
                            :title="m.title"
                            variant="subtle"
                            class="rounded-lg"
                        >
                            <Sparkline
                                :path="spark(data.search.data.series, m.key, 320, 120)"
                                class="h-28"
                            />
                        </UPageCard>
                    </UPageGrid>
                    <p
                        v-if="qualityText(data.search.data.series.meta?.quality)"
                        class="text-muted text-xs"
                    >
                        {{ qualityText(data.search.data.series.meta?.quality) }}
                    </p>
                    <UPageGrid class="gap-2 sm:gap-4 lg:grid-cols-2">
                        <UPageCard
                            v-for="b in searchBreakdowns"
                            :key="b.key"
                            :title="b.title"
                            variant="subtle"
                            class="rounded-lg"
                        >
                            <BarList
                                :result="data.search.data[b.key]"
                                :dim="b.dim"
                                metric="clicks"
                            />
                        </UPageCard>
                    </UPageGrid>
                </template>
            </section>
        </template>
    </div>
</template>
