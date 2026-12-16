<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

interface ReportActor {
    id: string
    username: string
    name: string
    image: string | null
}
interface ReportBase {
    id: string
    revision: number
    createdAt: string
    comment: string | null
    state: 'open' | 'resolved'
    reporter: ReportActor
}
interface ModerationFlags {
    spam: boolean
    hate: boolean
    infringe: boolean
    badImage: boolean
    other: boolean
}
interface UserReport extends ReportBase, ModerationFlags {
    reportee: ReportActor & { banned: boolean | null }
}
interface SetupReport extends ReportBase, ModerationFlags {
    setup: { id: string; name: string; hidAt: string | null; images: { url: string }[] }
}
interface ItemReport extends ReportBase {
    nameError: boolean
    irrelevant: boolean
    other: boolean
    item: CatalogItemView
}

const props = defineProps<{
    tab: 'user' | 'setup' | 'item'
    userReports: UserReport[]
    setupReports: SetupReport[]
    itemReports: ItemReport[]
    userActions: (report: UserReport) => DropdownMenuItem[][]
    setupActions: (report: SetupReport) => DropdownMenuItem[][]
    itemActions: (report: ItemReport) => DropdownMenuItem[][]
}>()
const emit = defineEmits<{ resolve: [id: string, revision: number, isResolved: boolean] }>()

const reasonLabels = {
    user: {
        spam: 'admin.reports.user.reasons.spam',
        hate: 'admin.reports.user.reasons.malicious',
        infringe: 'admin.reports.user.reasons.infringement',
        badImage: 'admin.reports.user.reasons.inappropriate',
        other: 'admin.reports.user.reasons.other',
    },
    setup: {
        spam: 'admin.reports.setup.reasons.spam',
        hate: 'admin.reports.setup.reasons.hate',
        infringe: 'admin.reports.setup.reasons.infringement',
        badImage: 'admin.reports.setup.reasons.extreme',
        other: 'admin.reports.setup.reasons.other',
    },
    item: {
        nameError: 'admin.reports.item.reasons.wrongName',
        irrelevant: 'admin.reports.item.reasons.unrelated',
        other: 'admin.reports.item.reasons.other',
    },
} as const

const reasonsFor = (report: object, map: Record<string, string>) =>
    Object.entries(map).flatMap(([k, l]) => (Reflect.get(report, k) ? [l] : []))

const cards = computed(() => {
    const empty = {
        user: null as UserReport['reportee'] | null,
        setup: null as SetupReport['setup'] | null,
        item: null as CatalogItemView | null,
    }
    if (props.tab === 'user')
        return props.userReports.map((r) => ({
            ...empty,
            report: r,
            actions: props.userActions(r),
            labels: reasonsFor(r, reasonLabels.user),
            user: r.reportee,
        }))
    if (props.tab === 'setup')
        return props.setupReports.map((r) => ({
            ...empty,
            report: r,
            actions: props.setupActions(r),
            labels: reasonsFor(r, reasonLabels.setup),
            setup: r.setup,
        }))
    return props.itemReports.map((r) => ({
        ...empty,
        report: r,
        actions: props.itemActions(r),
        labels: reasonsFor(r, reasonLabels.item),
        item: r.item,
    }))
})

const itemCategory = useItemCategory()
const setupPath = useSetupPath()
</script>

<template>
    <UPageList class="gap-4">
        <UCard v-for="c in cards" :key="c.report.id">
            <template #header>
                <AdminReportHeader
                    :id="c.report.id"
                    :is-resolved="c.report.state === 'resolved'"
                    :created-at="c.report.createdAt"
                    :reporter="c.report.reporter"
                    :actions="c.actions"
                    @resolve="
                        (id, isResolved) => emit('resolve', id, c.report.revision, isResolved)
                    "
                />
            </template>

            <div class="grid w-full grid-cols-1 items-start gap-4 sm:grid-cols-2">
                <UPageCard
                    v-if="c.user"
                    :to="`/@${c.user.username}`"
                    target="_blank"
                    :ui="{ container: 'p-2 sm:p-2' }"
                >
                    <UUser
                        :name="c.user.name"
                        :description="`@${c.user.username}`"
                        :avatar="{
                            src: c.user.image || undefined,
                            alt: c.user.name,
                            icon: 'mingcute:user-3-fill',
                        }"
                    >
                        <template #trailing>
                            <UBadge
                                v-if="c.user.banned"
                                :label="$t('admin.reports.user.banned')"
                                color="error"
                                variant="subtle"
                            />
                        </template>
                    </UUser>
                </UPageCard>

                <UPageCard
                    v-else-if="c.setup"
                    :to="setupPath(c.setup.id)"
                    target="_blank"
                    :ui="{ container: 'p-2 sm:p-2' }"
                >
                    <div class="flex items-center gap-3">
                        <NuxtImg
                            v-if="c.setup.images?.length"
                            :src="c.setup.images[0]?.url"
                            :width="64"
                            :height="64"
                            format="avif"
                            alt=""
                            loading="lazy"
                            class="aspect-square size-16 shrink-0 rounded-lg object-cover"
                        />
                        <div class="flex min-w-0 flex-col gap-1">
                            <p class="text-sm leading-tight font-medium">{{ c.setup.name }}</p>
                            <UBadge
                                v-if="c.setup.hidAt"
                                :label="$t('admin.reports.setup.hidden')"
                                color="warning"
                                variant="subtle"
                                class="w-fit"
                            />
                        </div>
                    </div>
                </UPageCard>

                <UPageCard
                    v-else-if="c.item"
                    :to="c.item.primarySource?.canonicalUrl"
                    target="_blank"
                    :ui="{ container: 'p-2 sm:p-2' }"
                >
                    <div class="flex items-center gap-1">
                        <NuxtImg
                            v-if="c.item.image"
                            :src="c.item.image"
                            :width="64"
                            :height="64"
                            format="avif"
                            alt=""
                            loading="lazy"
                            class="aspect-square size-16 shrink-0 rounded-lg object-cover"
                        />
                        <div class="flex min-w-0 flex-col gap-1 px-2">
                            <p class="text-sm leading-tight font-medium break-words">
                                {{ c.item.displayNameOverride || c.item.name }}
                            </p>
                            <p class="text-dimmed line-clamp-1 text-[10px] leading-tight break-all">
                                {{ c.item.name }}
                            </p>
                            <div class="flex flex-wrap items-center gap-1">
                                <UBadge
                                    :label="c.item.primarySource?.providerKey"
                                    variant="outline"
                                    size="sm"
                                    class="rounded-full px-2.5"
                                />
                                <UBadge
                                    :label="
                                        itemCategory[c.item.category as keyof typeof itemCategory]
                                            .label
                                    "
                                    variant="outline"
                                    size="sm"
                                    class="rounded-full px-2.5"
                                />
                            </div>
                        </div>
                    </div>
                </UPageCard>

                <AdminReportReasons :labels="c.labels" :comment="c.report.comment" />
            </div>
        </UCard>
    </UPageList>
</template>
