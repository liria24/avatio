<script lang="ts" setup>
interface AdminDiscordStatus {
    oauthEnabled: boolean
    notificationsEnabled: boolean
    linkedAccount: {
        id: string
        discordUserId: string
        createdAt: string
    } | null
    syncedAdmins: {
        userId: string
        username: string
        name: string
        discordUserId: string
    }[]
    syncState: {
        revision: number
        updatedAt: string | null
    }
}

const route = useRoute()
const toast = useToast()
const client = useAuthClient()
const discordFetch = useFetch<AdminDiscordStatus>('/api/admin/discord', {
    dedupe: 'defer',
})
const { data, status, refresh } = discordFetch

defineExpose({ refresh })

await discordFetch

const linking = ref(false)
const unlinking = ref(false)
const syncing = ref(false)

const oauthError = computed(() =>
    typeof route.query.error === 'string' && route.query.error ? route.query.error : null,
)

const linkDiscord = async () => {
    linking.value = true
    try {
        await callAuth(
            client,
            (c) =>
                c.linkSocial({
                    provider: 'discord',
                    callbackURL: '/admin/config',
                    errorCallbackURL: '/admin/config',
                }),
            'Failed to start Discord linking.',
        )
    } catch (error) {
        console.error('Failed to link Discord account:', error)
        toast.add({
            title: error instanceof Error ? error.message : 'Failed to start Discord linking.',
            color: 'error',
        })
    } finally {
        linking.value = false
    }
}

const unlinkDiscord = async () => {
    unlinking.value = true
    try {
        await $fetch('/api/admin/discord', { method: 'DELETE' })
        await refresh()
        toast.add({ title: 'Discord account unlinked', color: 'success' })
    } catch (error) {
        console.error('Failed to unlink Discord account:', error)
        toast.add({ title: 'Failed to unlink Discord account', color: 'error' })
    } finally {
        unlinking.value = false
    }
}

const syncAdmins = async () => {
    syncing.value = true
    try {
        const result = await $fetch<
            | { synced: true; revision: number; activeCount: number }
            | { synced: false; reason: string }
        >('/api/admin/discord/sync', { method: 'POST' })
        await refresh()
        if (result.synced) {
            toast.add({
                title: `Synced ${result.activeCount} admin(s) (rev ${result.revision})`,
                color: 'success',
            })
        } else {
            toast.add({
                title: `Discord sync skipped (${result.reason})`,
                color: 'warning',
            })
        }
    } catch (error) {
        console.error('Failed to sync Discord admins:', error)
        toast.add({ title: 'Failed to sync Discord admins', color: 'error' })
    } finally {
        syncing.value = false
    }
}
</script>

<template>
    <UPageCard
        title="Discord / Liria Bot"
        description="Link an admin Discord account for Liria Bot (/whoami, /route, /test) and sync active admins via Cloudflare Worker OIDC."
        variant="subtle"
    >
        <div class="flex flex-col gap-4">
            <UAlert
                v-if="oauthError"
                icon="mingcute:alert-fill"
                color="error"
                variant="subtle"
                :title="`Discord linking failed: ${oauthError}`"
            />

            <div class="flex flex-wrap items-center gap-3">
                <template v-if="data?.linkedAccount">
                    <UBadge
                        icon="mingcute:discord-fill"
                        :label="`Linked: ${data.linkedAccount.discordUserId}`"
                        color="neutral"
                        variant="soft"
                        size="lg"
                        class="font-mono"
                    />
                    <UButton
                        icon="mingcute:unlink-line"
                        label="Unlink Discord"
                        color="error"
                        variant="subtle"
                        :loading="unlinking || status === 'pending'"
                        @click="unlinkDiscord"
                    />
                </template>
                <template v-else>
                    <UButton
                        icon="mingcute:discord-fill"
                        label="Link Discord"
                        color="neutral"
                        variant="subtle"
                        :disabled="!data?.oauthEnabled"
                        :loading="linking || status === 'pending'"
                        @click="linkDiscord"
                    />
                    <span v-if="data && !data.oauthEnabled" class="text-muted text-xs">
                        DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET are not configured.
                    </span>
                </template>

                <UButton
                    icon="mingcute:refresh-1-line"
                    label="Sync admins now"
                    color="neutral"
                    variant="soft"
                    class="ml-auto"
                    :disabled="!data?.notificationsEnabled"
                    :loading="syncing"
                    @click="syncAdmins"
                />
            </div>

            <div class="text-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                <span class="font-mono">Revision: {{ data?.syncState.revision ?? 0 }}</span>
                <span v-if="data?.syncState.updatedAt">
                    Last updated:
                    <NuxtTime
                        :datetime="data.syncState.updatedAt"
                        date-style="short"
                        time-style="short"
                    />
                </span>
                <span>Synced active admins: {{ data?.syncedAdmins.length ?? 0 }}</span>
            </div>

            <div v-if="data?.syncedAdmins.length" class="flex flex-wrap gap-2">
                <UBadge
                    v-for="admin in data.syncedAdmins"
                    :key="admin.userId"
                    color="neutral"
                    variant="outline"
                    class="font-mono"
                >
                    {{ admin.name }} (@{{ admin.username }}) · {{ admin.discordUserId }}
                </UBadge>
            </div>
        </div>
    </UPageCard>
</template>
