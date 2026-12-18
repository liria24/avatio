<script lang="ts" setup>
const auditActionLabels: Record<AuditActionType, string> = {
    user_create: 'Created user',
    user_ban: 'Banned user',
    user_unban: 'Unbanned user',
    user_delete: 'Deleted user',
    user_role_change: 'Changed user role',
    user_sessions_revoke: 'Revoked user sessions',
    user_shop_verify: 'Verified user shop',
    user_shop_unverify: 'Unverified user shop',
    user_badge_grant: 'Granted user badge',
    user_badge_revoke: 'Revoked user badge',
    setup_hide: 'Hidden setup',
    setup_unhide: 'Unhidden setup',
    setup_delete: 'Deleted setup',
    report_resolve: 'Resolved report',
    feedback_close: 'Closed feedback',
    changelog_create: 'Created changelog',
    config_update: 'Updated config',
    item_update: 'Updated item',
    catalog_revalidate: 'Queued catalog revalidation',
    email_update: 'Updated email',
    email_reply: 'Replied to email',
    report_job_run: 'Ran report job',
    cleanup: 'Performed cleanup',
    image_upload_url_create: 'Created image upload URL',
    image_upload_complete: 'Completed image upload',
    image_move: 'Moved image',
    image_delete: 'Deleted image',
    image_cleanup: 'Cleaned up image',
    discord_admin_sync: 'Synced Discord admins',
    discord_unlink: 'Unlinked Discord account',
}

const { data, refresh } = await useFetch('/api/admin/audit-log', {
    dedupe: 'defer',
    transform: (res) => ({
        data: Object.entries(
            res.data.reduce<Record<string, typeof res.data>>((groups, log) => {
                const date = new Date(log.createdAt).toLocaleDateString('ja-JP', {
                    year: 'numeric',
                    month: '2-digit',
                    day: '2-digit',
                    timeZone: 'Asia/Tokyo',
                })
                ;(groups[date] ??= []).push(log)
                return groups
            }, {}),
        ).map(([date, items]) => ({ date, items })),
        pagination: res.pagination,
    }),
    default: () => ({
        data: [],
        pagination: { page: 1, limit: 0, total: 0, totalPages: 0, hasPrev: false, hasNext: false },
    }),
})

useSeo({ title: 'Admin - Audit Logs' })
</script>

<template>
    <UDashboardPanel id="audit-logs">
        <template #header>
            <UDashboardNavbar title="Audit Logs">
                <template #trailing>
                    <UButton
                        loading-auto
                        icon="mingcute:refresh-2-line"
                        variant="ghost"
                        size="sm"
                        @click="refresh()"
                    />
                </template>
            </UDashboardNavbar>
        </template>
        <template #body>
            <UPageList>
                <template v-for="group in data.data" :key="`group-${group.date}`">
                    <div class="p-1 font-mono text-xs">{{ group.date }}</div>
                    <div
                        v-for="log in group.items"
                        :key="`log-${log.id}`"
                        class="odd:bg-muted/50 text-toned flex items-center gap-3 p-1 font-mono text-xs"
                    >
                        <NuxtTime
                            :datetime="log.createdAt"
                            time-style="medium"
                            class="text-muted"
                        />
                        <NuxtLink v-if="log.user" :to="`/@${log.user.username}`">
                            <UAvatar
                                :src="log.user.image || undefined"
                                :alt="log.user.name"
                                icon="mingcute:user-3-fill"
                                size="3xs"
                            />
                        </NuxtLink>
                        <span> {{ auditActionLabels[log.action] }}: </span>
                        <p>{{ log.details }}</p>
                    </div>
                </template>
            </UPageList>
        </template>
    </UDashboardPanel>
</template>
