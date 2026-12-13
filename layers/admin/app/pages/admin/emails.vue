<script lang="ts" setup>
const tab = ref<'inbox' | 'archived'>('inbox')
const { data, refresh, status } = await useFetch<Email[]>('/api/admin/emails', {
    dedupe: 'defer',
    query: computed(() => ({ archived: tab.value === 'archived' ? 'true' : undefined })),
})
const emailSlideover = useEmailDetailSlideover({ props: { modal: false } })

const openEmail = (email: Email) => {
    if (!email.isRead) {
        email.isRead = true
        $fetch(`/api/admin/emails/${email.id}`, { method: 'PATCH', body: { isRead: true } }).catch(
            () => (email.isRead = false),
        )
    }
    emailSlideover.open({
        email,
        onArchive: (id) => data.value && (data.value = data.value.filter((e) => e.id !== id)),
    })
}

const groupedEmails = computed(() => {
    if (!data.value?.length) return []
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
    const weekStart = new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate() - ((today.getDay() + 6) % 7),
    )
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    const buckets = new Map<string, { label: string | null; order: number; emails: Email[] }>()
    const monthFmt = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'Asia/Tokyo' })

    for (const email of data.value) {
        const d = new Date(email.receivedAt)
        const [key, label, order] =
            d >= today
                ? ['__today__', null, 1e9]
                : d >= yesterday
                  ? ['__yesterday__', 'Yesterday', 1e9 - 1]
                  : d >= weekStart
                    ? ['__week__', 'This Week', 1e9 - 2]
                    : d >= monthStart
                      ? ['__month__', 'This Month', 1e9 - 3]
                      : d.getFullYear() === now.getFullYear()
                        ? [
                              `m_${d.getFullYear()}_${d.getMonth()}`,
                              monthFmt.format(new Date(d.getFullYear(), d.getMonth(), 1)),
                              d.getFullYear() * 100 + d.getMonth(),
                          ]
                        : [
                              `y_${d.getFullYear()}`,
                              String(d.getFullYear()),
                              d.getFullYear() * 100 + 11,
                          ]
        let bucket = buckets.get(key)
        if (!bucket) buckets.set(key, (bucket = { label, order, emails: [] }))
        bucket.emails.push(email)
    }
    return [...buckets.values()].sort((a, b) => b.order - a.order)
})

useSeo({ title: 'Admin - Emails' })
</script>

<template>
    <UDashboardPanel id="emails" :ui="{ body: 'gap-4 sm:gap-4 p-2 sm:p-2' }" class="max-w-[100qw]">
        <template #header>
            <UDashboardNavbar title="Emails">
                <template #trailing>
                    <UButton
                        loading-auto
                        icon="mingcute:refresh-2-line"
                        variant="ghost"
                        size="sm"
                        @click="refresh()"
                    />
                </template>
                <template #right>
                    <UButton icon="mingcute:send-fill" label="New Mail" color="neutral" />
                </template>
            </UDashboardNavbar>
        </template>

        <template #body>
            <UTabs
                v-model="tab"
                :items="[
                    { label: 'Inbox', value: 'inbox' },
                    { label: 'Archived', value: 'archived' },
                ]"
                color="neutral"
                :ui="{ list: 'bg-transparent p-0 w-fit', indicator: 'inset-0' }"
                class="mx-1 mt-1 w-fit"
            />
            <UEmpty
                v-if="status !== 'pending' && !data?.length"
                icon="mingcute:mail-fill"
                title="No emails found"
            />
            <div v-else class="flex flex-col gap-6">
                <div
                    v-for="group in groupedEmails"
                    :key="group.label ?? '__today__'"
                    class="flex flex-col gap-1"
                >
                    <template v-if="group.label">
                        <span class="text-toned mx-3 mb-2 text-sm leading-none font-medium">{{
                            group.label
                        }}</span>
                        <USeparator />
                    </template>
                    <div class="flex flex-col">
                        <UButton
                            v-for="email in group.emails"
                            :key="email.id"
                            variant="ghost"
                            class="flex items-center gap-2 p-3 text-xs leading-none"
                            @click="openEmail(email)"
                        >
                            <span
                                class="w-48 truncate text-left"
                                :class="{ 'text-muted': email.isRead }"
                                >{{ formatEmailSender(email) }}</span
                            >
                            <p class="text-toned truncate" :class="{ 'text-muted': email.isRead }">
                                {{ email.subject ?? '(no subject)' }}
                                <span v-if="email.snippet" class="text-dimmed">{{
                                    email.snippet
                                }}</span>
                            </p>
                            <NuxtTime
                                :datetime="email.receivedAt"
                                relative
                                locale="en"
                                class="w-32 shrink-0 text-right leading-none"
                                :class="{ 'text-muted': email.isRead }"
                            />
                        </UButton>
                    </div>
                </div>
            </div>
        </template>
    </UDashboardPanel>
</template>
