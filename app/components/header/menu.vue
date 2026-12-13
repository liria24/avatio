<script setup lang="ts">
const { user, loggedIn, signOut } = useUserSession()
const { data: sessions, load: loadSessions, switchAccount, switching } = useDeviceSessions()
const toast = useActionToast()
const colorMode = useColorMode()
const login = useLoginModal()
const feedback = useFeedbackModal()
const localePath = useLocalePath()
const { t, locales, setLocale } = useI18n()
const open = ref(false)
watch(open, (v) => v && loggedIn.value && void loadSessions())

const onSwitchAccount = async (session: DeviceSession) => {
    toast.raw.add({
        id: 'switching-account',
        icon: 'svg-spinners:ring-resize',
        title: t('header.menu.switchAccount'),
        description: t('loading'),
        progress: false,
    })
    try {
        await switchAccount(session)
    } catch {
        console.error('Failed to switch account.')
        toast.error(t('header.menu.switchAccountFailed'), { id: 'switching-account' })
    }
}

const THEMES = [
    ['system', 'mingcute:monitor-fill'],
    ['light', 'mingcute:sun-fill'],
    ['dark', 'mingcute:moon-fill'],
] as const

const items = computed(() => [
    [{ to: localePath({ path: `/@${user.value?.username}` }), slot: 'user' }],
    [
        {
            label: t('header.menu.bookmarks'),
            icon: 'mingcute:bookmark-fill',
            to: localePath({ path: '/bookmarks' }),
        },
        {
            label: t('header.menu.settings'),
            icon: 'mingcute:settings-1-fill',
            to: localePath({ path: '/settings' }),
        },
    ],
    [
        {
            label: t('header.menu.feedback'),
            icon: 'mingcute:chat-3-fill',
            onSelect: () => feedback.open(),
        },
        {
            label: t('theme'),
            icon: 'mingcute:moon-fill',
            children: THEMES.map(([pref, icon]) => ({
                label: t(pref),
                icon,
                onSelect: () => (colorMode.preference = pref),
            })),
        },
        {
            label: t('language'),
            icon: 'mingcute:translate-2-line',
            children: locales.value.map((l) => ({
                label: l.name,
                icon: l.icon,
                onSelect: () => setLocale(l.code),
            })),
        },
    ],
    [
        {
            label: t('header.menu.switchAccount'),
            icon: 'mingcute:group-2-fill',
            children: [
                ...(sessions.value?.map((s) => ({
                    label: s.user.name,
                    disabled: switching.value || s.user.id === user.value?.id,
                    avatar: {
                        src: s.user.image || undefined,
                        alt: s.user.name,
                        icon: 'mingcute:user-3-fill',
                    },
                    onSelect: () => onSwitchAccount(s),
                })) || []),
                {
                    label: t('header.menu.newAccount'),
                    icon: 'mingcute:user-add-2-fill',
                    onSelect: () => login.open(),
                },
            ],
        },
        {
            label: t('header.menu.logout'),
            icon: 'mingcute:open-door-fill',
            onSelect: async () => {
                const currentUserId = user.value?.id
                await signOut({
                    onSuccess: async () => {
                        if (currentUserId)
                            await clearSetupDraftRecoveryForOwner(currentUserId).catch(() => null)
                        clearNuxtData()
                        reloadNuxtApp({ force: true })
                    },
                })
            },
        },
    ],
])
</script>

<template>
    <UDropdownMenu v-model:open="open" :items>
        <button
            type="button"
            :disabled="switching"
            :aria-label="$t('header.userMenu')"
            class="ring-accented size-8 cursor-pointer rounded-full ring-0 transition-all select-none hover:ring-4"
        >
            <UAvatar
                :src="user?.image || undefined"
                :alt="user?.name"
                icon="mingcute:user-3-fill"
            />
        </button>
        <template #user>
            <UUser
                :name="user?.name"
                :description="`@${user?.username}`"
                :avatar="{
                    src: user?.image || undefined,
                    alt: user?.name,
                    icon: 'mingcute:user-3-fill',
                }"
                :ui="{ description: 'font-mono max-w-32 break-all line-clamp-1' }"
            />
        </template>
    </UDropdownMenu>
</template>
