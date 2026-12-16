<script setup lang="ts">
const { locale } = useI18n()
const [setupHide, setupUnhide, modalImageViewer, setupPath] = [
    useSetupHideModal(),
    useSetupUnhideModal(),
    useImageViewerModal(),
    useSetupPath(),
]
const rowSelection = ref<Record<string, boolean>>({})
const filter = ref(['hidden', 'unhidden', 'public', 'private'])
const searchQuery = ref('')

const { data, status, refresh } = await useFetch('/api/admin/setups', {
    dedupe: 'defer',
    query: {
        q: searchQuery,
        hidden: dualFilter(filter, 'hidden', 'unhidden'),
        private: dualFilter(filter, 'private', 'public'),
    },
})

const filterOptions = [
    { value: 'hidden', label: 'Hidden', icon: 'mingcute:eye-close-line' },
    { value: 'unhidden', label: 'Unhidden', icon: 'mingcute:eye-fill' },
    { value: 'public', label: 'Public', icon: 'mingcute:earth-2-fill' },
    { value: 'private', label: 'Private', icon: 'mingcute:lock-fill' },
]
const columns = [
    { accessorKey: 'name', header: 'Setup', meta: { class: { td: 'max-w-sm' } } },
    { accessorKey: 'images', header: 'Images' },
    { accessorKey: 'user', header: 'User' },
    timeColumn('createdAt', 'Created', locale),
    timeColumn('updatedAt', 'Updated', locale),
    { accessorKey: 'hidAt', header: 'Hidden' },
]
const getContextMenu = ({ original: s }: { original: NonNullable<typeof data.value>[number] }) => [
    [{ to: setupPath(s.id), label: 'View', icon: 'mingcute:sparkles-fill' }],
    [
        {
            label: s.hidAt ? 'Unhide' : 'Hide',
            icon: s.hidAt ? 'mingcute:eye-fill' : 'mingcute:eye-close-line',
            onSelect: () =>
                (s.hidAt ? setupUnhide : setupHide).open({ setupId: s.id, onSuccess: refresh }),
        },
    ],
]

useSeo({ title: 'Admin - Setups' })
</script>

<template>
    <UDashboardPanel id="setups" :ui="{ body: 'gap-2 sm:gap-2 p-0 sm:p-0' }" class="max-w-[100qw]">
        <template #header><UDashboardNavbar title="Setups" /></template>
        <template #body>
            <AdminDataTable
                v-model:search-query="searchQuery"
                v-model:filter="filter"
                v-model:row-selection="rowSelection"
                :data
                :refresh
                :loading="status === 'pending'"
                :filter-options
                :get-row-context-menu-items="getContextMenu"
                :columns
                class="max-h-[calc(99dvh-var(--ui-header-height))] grow"
            >
                <template #name-cell="{ row }">
                    <ULink :to="setupPath(row.original.id)" class="flex w-fit items-center gap-1">
                        <span class="underline underline-offset-4">{{ row.original.name }}</span>
                        <Icon
                            v-if="row.original.public === false"
                            name="mingcute:lock-fill"
                            size="14"
                            class="shrink-0"
                        />
                    </ULink>
                </template>
                <template #images-cell="{ row }">
                    <div class="flex items-center gap-1">
                        <button
                            v-for="(image, index) in row.original.images"
                            :key="image.id"
                            type="button"
                            :aria-label="
                                $t('imageViewer.open', {
                                    name: row.original.name,
                                    index: index + 1,
                                })
                            "
                            aria-haspopup="dialog"
                            class="shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
                            @click="
                                modalImageViewer.open({ src: image.url, alt: row.original.name })
                            "
                        >
                            <NuxtImg
                                :src="image.url"
                                alt=""
                                width="32"
                                height="32"
                                class="aspect-square size-8 cursor-pointer rounded-md object-cover"
                            />
                        </button>
                    </div>
                </template>
                <template #user-cell="{ row }">
                    <ULink
                        :to="`/@${row.original.user.username}`"
                        class="flex w-fit items-center gap-2"
                    >
                        <UAvatar
                            :src="row.original.user.image || undefined"
                            alt=""
                            icon="mingcute:user-3-fill"
                            size="2xs"
                        />
                        <span class="underline underline-offset-4">{{
                            row.original.user.name
                        }}</span>
                    </ULink>
                </template>
            </AdminDataTable>
        </template>
    </UDashboardPanel>
</template>
