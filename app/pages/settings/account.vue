<script lang="ts" setup>
definePageMeta({ auth: 'user' })

const toast = useActionToast()
const { t, localeProperties } = useI18n()
const localePath = useLocalePath()
const { user, signOut } = useUserSession()
const auth = useAuthClient()
const { data: sessions, load: loadSessions, revokeOtherSessions } = useDeviceSessions()
const modalDeleteUser = ref(false)
const [, { data: linkedAccounts }] = await Promise.all([
    loadSessions(),
    useFetch('/api/users/me/accounts'),
])

const PROVIDERS: Record<string, { name: string; icon: string }> = {
    twitter: { name: 'X (Twitter)', icon: 'mingcute:social-x-fill' },
    credential: { name: 'Email/Password', icon: 'mingcute:user-4-fill' },
}
const visibleLinkedAccounts = computed(() =>
    (linkedAccounts.value ?? []).filter((account) => account.providerId !== 'discord'),
)
const sessionCards = computed(() =>
    [
        {
            key: 'others',
            title: t('settings.account.logoutOthers'),
            description: t('settings.account.logoutOthersDesc'),
            button: t('settings.account.logoutOthersButton'),
            action: () => revokeOtherSessions(),
        },
        (sessions.value?.length || 0) > 1 && {
            key: 'all',
            title: t('settings.account.logoutAll'),
            description: t('settings.account.logoutAllDesc'),
            button: t('settings.account.logoutAllButton'),
            action: () =>
                signOut({
                    onSuccess: async () => {
                        await clearAllSetupDraftRecovery().catch(() => null)
                        clearNuxtData()
                        reloadNuxtApp({ force: true })
                    },
                }),
        },
    ].filter((c): c is Exclude<typeof c, false> => Boolean(c)),
)

const deleteUser = async () => {
    try {
        if (!auth) throw new Error('Auth client is unavailable.')
        const deletedUserId = user.value?.id
        await auth.deleteUser({ callbackURL: localePath({ path: '/' }) })
        if (deletedUserId) await clearSetupDraftRecoveryForOwner(deletedUserId).catch(() => null)
        clearNuxtData()
        toast.success(t('settings.account.toast.deleted'), {
            description: t('settings.account.toast.deleteDescription'),
        })
        navigateTo(localePath({ path: '/' }), { external: true })
    } catch (error) {
        console.error('Error deleting user:', error)
        toast.error(t('settings.account.toast.deleteFailed'), {
            description: t('settings.account.toast.deleteFailedDescription'),
        })
    }
}

useSeo({ title: t('settings.title'), description: t('settings.description') })
</script>

<template>
    <NuxtLayout name="settings" :title="$t('settings.account.title')">
        <UAlert
            v-if="user?.role === 'admin'"
            icon="mingcute:shield-shape-fill"
            :title="$t('settings.account.adminBanner')"
            variant="soft"
            color="neutral"
        />

        <section id="linked" class="flex flex-col gap-4">
            <h3 class="text-muted text-sm leading-none font-semibold text-nowrap">
                {{ $t('settings.account.linkedAccounts') }}
            </h3>
            <UCard :ui="{ body: 'flex flex-col gap-6' }">
                <div
                    v-for="account in visibleLinkedAccounts"
                    :key="account.providerId"
                    class="flex items-center gap-3"
                >
                    <Icon
                        :name="PROVIDERS[account.providerId]?.icon || 'mingcute:question-fill'"
                        size="24"
                    />
                    <span class="font-medium">{{ PROVIDERS[account.providerId]?.name }}</span>
                    <UBadge
                        icon="mingcute:check-line"
                        :label="
                            $t('settings.account.linked', {
                                date: new Date(account.createdAt).toLocaleDateString(
                                    localeProperties.language || 'ja-JP',
                                    { timeZone: 'Asia/Tokyo' },
                                ),
                            })
                        "
                        size="lg"
                        variant="soft"
                        class="ml-auto"
                    />
                </div>
            </UCard>
        </section>

        <section id="manage" class="flex flex-col gap-6 px-2">
            <h3 class="text-muted text-sm leading-none font-semibold text-nowrap">
                {{ $t('settings.account.manage') }}
            </h3>
            <UPageCard
                v-for="card in sessionCards"
                :key="card.key"
                :title="card.title"
                :description="card.description"
                orientation="horizontal"
                variant="naked"
            >
                <UButton
                    :label="card.button"
                    color="neutral"
                    variant="subtle"
                    block
                    class="ml-auto w-fit min-w-48"
                    @click="card.action()"
                />
            </UPageCard>
            <UPageCard
                :title="$t('settings.account.deleteAccount')"
                :description="$t('settings.account.deleteAccountDesc')"
                orientation="horizontal"
                variant="naked"
            >
                <UModal v-model:open="modalDeleteUser" :title="$t('modal.deleteAccount.title')">
                    <UButton
                        :label="$t('settings.account.deleteAccount')"
                        color="error"
                        variant="subtle"
                        block
                        class="ml-auto w-fit min-w-48"
                    />
                    <template #body>
                        <UAlert
                            icon="mingcute:delete-2-fill"
                            :title="$t('modal.deleteAccount.confirm')"
                            :description="$t('modal.deleteAccount.description')"
                            color="error"
                            variant="subtle"
                        />
                    </template>
                    <template #footer>
                        <div class="flex w-full items-center justify-end gap-2">
                            <UButton
                                :label="$t('cancel')"
                                variant="ghost"
                                @click="modalDeleteUser = false"
                            />
                            <UButton
                                :label="$t('delete')"
                                color="error"
                                variant="solid"
                                loading-auto
                                @click="deleteUser"
                            />
                        </div>
                    </template>
                </UModal>
            </UPageCard>
        </section>
    </NuxtLayout>
</template>
