<script setup lang="ts">
import type { CommandPaletteItem } from '@nuxt/ui'

const emit = defineEmits<{ select: [user: Serialized<User>] }>()
const open = defineModel<boolean>({ default: false })
const toast = useActionToast()
const { t } = useI18n()
const requestFetch = useRequestFetch()
const searchTerm = ref('')

const { state, setQuery, reload } = useAsyncOptions<Serialized<User>>(
    async (query, { signal }) =>
        requestFetch<Serialized<User>[]>('/api/users', {
            query: { q: query.trim() || undefined, limit: 24 },
            signal,
        }),
    { debounce: 300 },
)

watch(
    open,
    (isOpen) =>
        isOpen && state.value.status === 'idle' && state.value.items.length === 0 && reload(),
)
watch(searchTerm, (next) => open.value && setQuery(next))

const onSelect = async (username: string) => {
    try {
        const user = await requestFetch<Serialized<User>>(`/api/users/${username}`)
        emit('select', {
            id: user.id,
            username: user.username,
            createdAt: user.createdAt,
            name: user.name,
            image: user.image,
            bio: user.bio,
            links: user.links,
        })
        open.value = false
        searchTerm.value = ''
    } catch (error) {
        console.error('User not found:', error)
        toast.error(t('commandPalette.userSearch.userNotFound'), {
            id: 'user-not-found',
            description: t('commandPalette.userSearch.userNotFoundDescription'),
        })
    }
}

const groups = computed(() => {
    const result = []
    if (searchTerm.value.trim())
        result.push({
            id: 'user-from-id',
            label: t('commandPalette.userSearch.addFromId'),
            items: [
                {
                    id: 'user-from-id-item',
                    label: searchTerm.value,
                    onSelect: () => onSelect(searchTerm.value),
                },
            ] satisfies CommandPaletteItem[],
        })
    if (state.value.items.length)
        result.push({
            id: 'existing-users',
            label: t('commandPalette.userSearch.users'),
            items: state.value.items.map((user, index) => ({
                id: `existing-${index}`,
                label: user.name,
                avatar: { src: user.image || undefined },
                onSelect: () => onSelect(user.username),
            })) satisfies CommandPaletteItem[],
        })
    return result
})
</script>

<template>
    <UCommandPalette
        v-model:open="open"
        v-model:search-term="searchTerm"
        virtualize
        selection-behavior="replace"
        :loading="state.status === 'loading'"
        :placeholder="$t('commandPalette.userSearch.placeholder')"
        :groups
        :ui="{ input: '[&>input]:text-sm' }"
        class="max-h-80"
    />
</template>
