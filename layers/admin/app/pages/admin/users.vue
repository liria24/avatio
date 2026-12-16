<script lang="ts" setup>
const { locale } = useI18n()
const { unbanUser } = useAdmin()
const banUser = useBanUserModal()
const { badgeDefinitions } = useBadges()

const rowSelection = ref<Record<string, boolean>>({})
const filter = ref(['user', 'admin', 'unbanned'])
const searchQuery = ref('')

const { data, status, refresh } = await useFetch('/api/admin/user', {
    dedupe: 'defer',
    query: {
        searchValue: searchQuery,
        role: dualFilter(filter, 'user', 'admin', 'user', 'admin'),
        banned: dualFilter(filter, 'banned', 'unbanned'),
    },
})

const filterOptions = [
    { value: 'user', label: 'User', icon: 'mingcute:user-3-fill' },
    { value: 'admin', label: 'Admin', icon: 'mingcute:shield-shape-fill' },
    { value: 'unbanned', label: 'Unbanned', icon: 'mingcute:check-line' },
    { value: 'banned', label: 'Banned', icon: 'mingcute:forbid-circle-fill' },
]
const columns = [
    { accessorKey: 'user', header: 'User' },
    { accessorKey: 'username', header: '@', meta: { class: { td: 'text-xs' } } },
    timeColumn('createdAt', 'Created', locale),
    { accessorKey: 'badges', header: 'Badges' },
    { accessorKey: 'role', header: 'Role' },
    { accessorKey: 'banned', header: 'Banned' },
]
const getContextMenu = ({ original: u }: { original: NonNullable<typeof data.value>[number] }) => [
    [{ to: `/@${u.username}`, label: 'Profile', icon: 'mingcute:user-3-fill' }],
    [
        {
            label: 'Badges',
            icon: 'mingcute:medal-fill',
            children: Object.values(badgeDefinitions).map((d) => ({
                label: d.label,
                icon: d.icon,
            })),
        },
        {
            label: 'Role',
            icon: 'mingcute:shield-shape-fill',
            children: [
                { label: 'User', icon: 'mingcute:user-3-fill' },
                { label: 'Admin', icon: 'mingcute:shield-shape-fill' },
            ],
        },
        {
            label: u.banned ? 'Unban' : 'Ban',
            icon: u.banned ? 'mingcute:back-fill' : 'mingcute:forbid-circle-fill',
            onSelect: () =>
                u.banned
                    ? void unbanUser({ userId: u.id, onSuccess: () => refresh() })
                    : banUser.open({
                          userId: u.id,
                          username: u.username,
                          name: u.name,
                          image: u.image,
                          onSuccess: refresh,
                      }),
        },
    ],
]

useSeo({ title: 'Admin - Users' })
</script>

<template>
    <UDashboardPanel id="users" :ui="{ body: 'gap-2 sm:gap-2 p-0 sm:p-0' }" class="max-w-[100qw]">
        <template #header><UDashboardNavbar title="Users" /></template>
        <template #body>
            <AdminDataTable
                v-model:search-query="searchQuery"
                v-model:filter="filter"
                v-model:row-selection="rowSelection"
                :data
                :loading="status === 'pending'"
                :filter-options
                :refresh
                :get-row-context-menu-items="getContextMenu"
                :columns
                class="max-h-[calc(99dvh-var(--ui-header-height))] grow"
            >
                <template #user-cell="{ row }">
                    <ULink :to="`/@${row.original.username}`" class="flex items-center gap-2">
                        <UAvatar
                            :src="row.original.image || undefined"
                            alt=""
                            icon="mingcute:user-3-fill"
                            size="2xs"
                        />
                        <span class="underline underline-offset-4">{{ row.original.name }}</span>
                    </ULink>
                </template>
                <template #badges-cell="{ row }">
                    <UButton
                        v-if="row.original.badges.length"
                        :label="String(row.original.badges.length)"
                        variant="soft"
                        size="xs"
                    />
                </template>
            </AdminDataTable>
        </template>
    </UDashboardPanel>
</template>
