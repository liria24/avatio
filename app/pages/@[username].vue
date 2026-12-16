<script lang="ts" setup>
const { user: viewer } = useUserSession()
const { app } = useAppConfig()
const { locale, t } = useI18n()
const overlay = useOverlay()
const login = useLoginModal()
const reportUser = useReportUserModal()
const username = useRouteParams('username', undefined, { transform: String })
const { setups, status } = useSetupsList('owned', { username })
const { data: user, status: userStatus } = await useUser(username)

if (userStatus.value === 'success' && !user.value)
    showError({ status: 404, statusText: 'User Not Found' })

const safeLinks = computed(() => (user.value?.links ?? []).filter(isSafeHttpUrl))
const links = computed(() => safeLinks.value.map((to) => ({ ...useLinkAttributes(to), to })))
const banNoticeDescription = computed(() => {
    if (!user.value?.banned) return ''
    const reason = `${t('user.banReason')}: ${user.value.banReason || t('user.banReasonUnknown')}`
    if (!user.value.banExpires) return reason
    const expires = new Intl.DateTimeFormat(locale.value, {
        dateStyle: 'medium',
        timeZone: 'Asia/Tokyo',
    }).format(new Date(user.value.banExpires))
    return `${reason} / ${t('user.banExpires')}: ${expires}`
})
const banActions = computed(() => [
    {
        to: `mailto:${app.mailaddress}?subject=${t('user.objectToBanSubject')}%20(@${user.value?.username})`,
        target: '_blank',
        external: true,
        label: t('user.objectToBan'),
        variant: 'soft' as const,
    },
])

onBeforeRouteLeave(() => overlay.closeAll())
useSeo({
    title: user.value?.name,
    description: user.value?.bio || undefined,
    image: user.value?.image || '/ogp_2.png',
    schemaOrg: {
        webPage: { datePublished: user.value?.createdAt },
        person: { sameAs: safeLinks.value.length ? safeLinks.value : undefined },
    },
})
</script>

<template>
    <div
        v-if="(userStatus === 'success' && !user) || userStatus === 'error'"
        class="flex w-full flex-col items-center"
    >
        <p class="mt-5 text-zinc-400">{{ $t('errors.userDataFetchFailed') }}</p>
    </div>

    <div v-else-if="user" class="flex w-full flex-col gap-6 px-2">
        <LazyUAlert
            v-if="user.banned"
            icon="mingcute:forbid-circle-fill"
            :title="$t('user.bannedNotice')"
            :description="banNoticeDescription"
            variant="subtle"
            :actions="banActions"
            class="w-full"
        />

        <div class="flex w-full flex-col items-start gap-3">
            <div
                class="flex w-full flex-col items-start justify-between gap-3 sm:flex-row sm:items-center"
            >
                <div class="flex items-center gap-6">
                    <NuxtImg
                        v-if="user.image"
                        :src="user.image"
                        :width="88"
                        :height="88"
                        format="avif"
                        preload
                        alt=""
                        class="bg-muted aspect-square size-14 shrink-0 rounded-full object-cover sm:size-20"
                    />
                    <div
                        v-else
                        class="bg-muted flex size-14 shrink-0 items-center justify-center rounded-full md:size-20"
                    >
                        <Icon name="mingcute:user-3-fill" size="32" class="text-muted" />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <h1 class="text-2xl font-bold">{{ user.name }}</h1>
                            <UserBadges v-if="user.badges" :badges="user.badges" />
                        </div>
                        <div class="text-muted flex items-center gap-1 font-mono text-sm">
                            <span> @{{ user.username }} </span>
                            <Icon name="mingcute:calendar-2-fill" size="18" class="ml-2" />
                            <NuxtTime
                                v-if="user.createdAt"
                                :datetime="user.createdAt"
                                date-style="short"
                                :locale
                            />
                        </div>
                    </div>
                </div>
                <div class="flex items-center gap-1 self-end sm:self-auto">
                    <UButton
                        v-if="viewer?.username === user.username"
                        :to="$localePath({ path: '/settings' })"
                        :label="$t('user.editProfile')"
                        icon="mingcute:edit-3-fill"
                        variant="ghost"
                        size="sm"
                        class="self-end"
                    />
                    <UButton
                        v-if="!viewer || viewer.id !== user.id"
                        :label="$t('user.reportUser')"
                        icon="mingcute:flag-3-fill"
                        variant="ghost"
                        size="sm"
                        class="self-end"
                        @click="viewer ? reportUser.open({ userId: user.id }) : login.open()"
                    />
                </div>
            </div>

            <div class="flex w-full flex-col gap-3 px-2 empty:hidden">
                <div v-if="links?.length" class="flex flex-wrap items-center gap-2">
                    <UButton
                        v-for="(link, i) in links"
                        :key="`link-${i}`"
                        :to="link.to"
                        target="_blank"
                        external
                        :aria-label="link.label || link.to"
                        :icon="link.icon"
                        variant="ghost"
                    />
                </div>
                <div
                    v-if="user.bio?.length"
                    class="flex w-full flex-col gap-1 rounded-xl border border-zinc-400 px-4 py-3 dark:border-zinc-600"
                >
                    <span class="text-dimmed font-mono text-xs leading-none text-nowrap">bio</span>
                    <p class="text-relaxed sentence text-sm whitespace-pre-wrap">{{ user.bio }}</p>
                </div>
            </div>
        </div>

        <div v-if="user.publisherOwnerships?.length" class="mb-4 flex w-full flex-col gap-5 px-2">
            <div class="flex items-center gap-2">
                <Icon name="mingcute:store-fill" size="22" class="text-muted" />
                <h2 class="text-xl leading-none font-semibold text-nowrap">
                    {{ $t('user.publishers') }}
                </h2>
            </div>
            <div class="flex flex-wrap items-center gap-2">
                <UButton
                    v-for="{ id, publisherSource: s } in user.publisherOwnerships"
                    :key="id"
                    :to="s.canonicalUrl"
                    target="_blank"
                    external
                    variant="ghost"
                    class="gap-3 p-3"
                >
                    <div v-if="s.image" class="relative">
                        <NuxtImg
                            :src="s.image"
                            alt=""
                            :width="48"
                            :height="48"
                            format="avif"
                            fit="cover"
                            loading="lazy"
                            fetchpriority="low"
                            class="aspect-square size-10 shrink-0 rounded-lg object-cover"
                        />
                        <div
                            class="inset-ring-inverted/10 pointer-events-none absolute inset-0 rounded-md inset-ring-1"
                        />
                    </div>
                    <div
                        v-else
                        class="bg-muted flex aspect-square size-22 items-center justify-center rounded-lg sm:size-28"
                    >
                        <Icon
                            :name="
                                s.providerKey === 'booth' ? 'avatio:booth' : 'mingcute:store-fill'
                            "
                            size="24"
                            class="text-muted"
                        />
                    </div>
                    <div class="flex flex-col items-start gap-1">
                        <span
                            class="text-sm leading-none font-semibold text-zinc-800 dark:text-zinc-300"
                            >{{ s.name }}</span
                        >
                        <span
                            class="text-xs leading-none font-normal text-zinc-500 dark:text-zinc-500"
                            >{{ s.externalId }}</span
                        >
                    </div>
                </UButton>
            </div>
        </div>

        <USeparator />

        <div class="flex w-full flex-col gap-5 px-2">
            <div class="flex items-center gap-2">
                <Icon name="mingcute:dress-fill" size="22" class="text-muted" />
                <h2 class="text-xl leading-none font-semibold text-nowrap">
                    {{ $t('user.setups') }}
                </h2>
            </div>
            <SetupsList :setups :loading="status === 'pending'" />
        </div>
    </div>
</template>
