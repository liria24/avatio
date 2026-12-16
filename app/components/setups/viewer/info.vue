<script lang="ts" setup>
const { setup, sidebar } = defineProps<{ setup: Serialized<Setup>; sidebar?: boolean }>()
const { user } = useUserSession()
const setupDelete = useSetupDeleteModal()
const { locale } = useI18n()
const [DefineUserBadgeLink, ReuseUserBadgeLink] = createReusableTemplate<{
    author: Serialized<Setup>['user']
    truncate?: boolean
}>()
</script>

<template>
    <DefineUserBadgeLink v-slot="{ author, truncate }">
        <NuxtLink :to="`/@${author.username}`">
            <UUser
                :avatar="{ src: author.image || undefined, alt: '', icon: 'mingcute:user-3-fill' }"
                size="sm"
                :ui="
                    truncate
                        ? {
                              name: 'flex gap-1 items-center text-sm break-all line-clamp-1',
                              description: 'line-clamp-1 break-all wrap-anywhere',
                          }
                        : { name: 'flex gap-1 items-center text-sm' }
                "
            >
                <template #name>
                    <span>{{ author.name }}</span>
                    <LazyUserBadges
                        v-if="author.badges?.length"
                        :badges="author.badges"
                        size="sm"
                    />
                </template>
            </UUser>
        </NuxtLink>
    </DefineUserBadgeLink>

    <div class="grid gap-5" :class="{ 'lg:hidden': !sidebar }">
        <div v-if="user?.username === setup.user.username" class="grid grid-cols-2 gap-1">
            <UButton
                :to="`/setup/compose?edit=${setup.id}`"
                :label="$t('edit')"
                icon="mingcute:edit-3-fill"
                variant="soft"
                color="neutral"
                block
                class="rounded-full p-2"
            />
            <UButton
                :label="$t('delete')"
                icon="mingcute:delete-2-fill"
                variant="soft"
                color="neutral"
                block
                class="rounded-full p-2"
                @click="setupDelete.open({ setupId: setup.id })"
            />
        </div>

        <div class="flex items-center gap-1">
            <ReuseUserBadgeLink :author="setup.user" truncate />
            <UPopover
                v-if="setup.coauthors?.length"
                :content="{ align: 'end' }"
                :ui="{ content: 'flex flex-col gap-2 p-4 max-w-md rounded-lg' }"
            >
                <UTooltip :text="$t('setup.viewer.coauthors')" :delay-duration="100">
                    <div class="flex cursor-pointer items-center gap-1">
                        <Icon name="mingcute:add-line" size="16" class="text-muted ml-3 shrink-0" />
                        <UAvatarGroup size="sm" :max="2" :ui="{ base: '-ml-3' }" class="ml-3">
                            <UAvatar
                                v-for="c in setup.coauthors.slice(0, 2)"
                                :key="c.user.username"
                                :src="c.user.image || undefined"
                                alt=""
                                icon="mingcute:user-3-fill"
                            />
                        </UAvatarGroup>
                    </div>
                </UTooltip>
                <template #content>
                    <div class="flex items-center gap-1.5">
                        <Icon name="mingcute:group-2-fill" size="18" class="text-muted" />
                        <span class="text-sm leading-none font-medium">{{
                            $t('setup.viewer.coauthors')
                        }}</span>
                    </div>
                    <div
                        v-for="c in setup.coauthors"
                        :key="c.user.username"
                        class="ring-muted flex flex-col items-start gap-2 rounded-md p-3 ring-1"
                    >
                        <ReuseUserBadgeLink :author="c.user" />
                        <p class="text-toned text-xs">{{ c.note }}</p>
                    </div>
                </template>
            </UPopover>
        </div>

        <div class="text-muted flex items-center gap-1.5">
            <Icon name="mingcute:calendar-2-fill" size="16" />
            <NuxtTime
                :datetime="setup.createdAt"
                date-style="short"
                time-style="short"
                :locale
                class="font-mono text-sm leading-none text-nowrap"
            />
            <UTooltip v-if="setup.updatedAt !== setup.createdAt" :delay-duration="50">
                <div class="bg-muted flex rounded-md p-1">
                    <Icon name="mingcute:edit-3-fill" size="12" />
                </div>
                <template #content>
                    <NuxtTime
                        :datetime="setup.updatedAt"
                        date-style="short"
                        time-style="short"
                        :locale
                        class="text-muted font-mono text-xs leading-none text-nowrap"
                    />
                    <span class="text-muted text-xs leading-none text-nowrap">{{
                        $t('setup.viewer.editedAt')
                    }}</span>
                </template>
            </UTooltip>
        </div>

        <div v-if="setup.tags?.length" class="flex flex-wrap items-center gap-2.5 empty:hidden">
            <UButton
                v-for="(tag, i) in setup.tags"
                :key="`tag-${i}`"
                :to="$localePath({ path: '/search', query: { tag } })"
                :label="tag"
                variant="link"
                color="neutral"
                class="before:text-dimmed gap-1 rounded-full p-0 before:font-mono before:content-['#']"
            />
        </div>

        <UAlert
            v-if="!setup.public"
            icon="mingcute:lock-fill"
            :title="$t('setup.viewer.limitedPublic')"
            :description="$t('setup.viewer.limitedPublicDescription')"
            variant="subtle"
            color="neutral"
            :ui="{ title: 'leading-none text-nowrap', description: 'text-xs text-muted sentence' }"
        />
    </div>
</template>
