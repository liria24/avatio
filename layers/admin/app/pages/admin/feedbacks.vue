<script lang="ts" setup>
const { closeFeedback, openFeedback } = useAdmin()
const filter = ref(['open'])
const statusFilter = dualFilter(filter, 'open', 'closed', 'open', 'closed')
const { data, refresh } = await useFetch('/api/admin/feedbacks', {
    dedupe: 'defer',
    query: computed(() => ({ status: statusFilter.value ?? 'all' })),
})
const toggleFeedback = (feedbackId: number, isClosed: boolean) =>
    (isClosed ? openFeedback : closeFeedback)({ feedbackId, onSuccess: () => refresh() })

useSeo({ title: 'Admin - Feedbacks' })
</script>

<template>
    <UDashboardPanel
        id="feedbacks"
        :ui="{ body: 'gap-4 sm:gap-4 p-3 sm:p-5 max-h-[calc(99dvh-var(--ui-header-height))]' }"
    >
        <template #header>
            <UDashboardNavbar title="Feedbacks">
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
            <div class="flex items-center gap-1">
                <USelect
                    v-model="filter"
                    :items="[
                        { value: 'open', label: 'Open', icon: 'lucide:circle-dot' },
                        { value: 'closed', label: 'Closed', icon: 'lucide:circle-slash' },
                    ]"
                    multiple
                    placeholder="Filter"
                    icon="mingcute:filter-fill"
                    size="sm"
                    class="min-w-32 rounded-lg"
                />
            </div>
            <USeparator />
            <p v-if="!data?.length" class="text-muted text-center text-sm">
                {{ $t('admin.feedbacks.empty') }}
            </p>
            <div v-else class="flex flex-col gap-4">
                <div v-for="fb in data" :key="fb.id" class="text-muted flex flex-col gap-1 text-xs">
                    <div class="flex items-center gap-1">
                        <Icon
                            :name="fb.isClosed ? 'lucide:circle-slash' : 'lucide:circle-dot'"
                            size="18"
                            class="m-0.75"
                            :class="fb.isClosed ? 'text-purple-400' : 'text-success'"
                        />
                        <NuxtTime
                            :datetime="fb.createdAt"
                            relative
                            locale="en"
                            class="leading-none text-nowrap"
                        />
                        <span class="ml-auto font-mono leading-none text-nowrap">{{
                            fb.contextPath
                        }}</span>
                        <Icon name="lucide:dot" size="14" class="text-dimmed" />
                        <span class="font-mono">{{ fb.fingerprint.slice(0, 8) }}</span>
                        <UDropdownMenu
                            :items="[
                                {
                                    icon: fb.isClosed ? 'lucide:circle-dot' : 'lucide:circle-slash',
                                    label: $t(
                                        fb.isClosed
                                            ? 'admin.feedbacks.open'
                                            : 'admin.feedbacks.close',
                                    ),
                                    onSelect: () => toggleFeedback(fb.id, fb.isClosed),
                                },
                            ]"
                        >
                            <UButton icon="mingcute:more-2-line" variant="ghost" size="xs" />
                        </UDropdownMenu>
                    </div>
                    <p
                        class="ring-muted text-toned grow rounded-xl p-3 whitespace-pre-wrap ring-1 ring-inset"
                    >
                        {{ fb.comment }}
                    </p>
                </div>
            </div>
        </template>
    </UDashboardPanel>
</template>
