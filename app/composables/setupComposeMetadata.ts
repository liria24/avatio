import type { SetupComposeForm } from '@avatio/core/setups'
import type { Ref } from 'vue'

import type { User } from '../../shared/types/database'

export type ComposeUser = Pick<User, 'id' | 'username' | 'name' | 'image'>
export type ComposeCoauthor = SetupComposeForm['coauthors'][number] & { user: ComposeUser }

export const useSetupComposeMetadata = ({
    values,
    userEntities,
    setTags,
    setCoauthors: updateCoauthors,
}: {
    values: Readonly<Ref<SetupComposeForm>>
    userEntities: Ref<Record<string, ComposeUser>>
    setTags: (tags: SetupComposeForm['tags']) => void
    setCoauthors: (coauthors: SetupComposeForm['coauthors']) => void
}) => {
    const toast = useToast()
    const { t } = useI18n()

    const coauthors = computed<ComposeCoauthor[]>(() =>
        values.value.coauthors.map((c) => ({
            ...c,
            user: userEntities.value[c.userId] ?? {
                id: c.userId,
                username: c.username,
                name: c.username,
                image: null,
            },
        })),
    )

    const addTag = (tag: string) => {
        const normalized = tag.trim().slice(0, 32)
        if (!normalized || values.value.tags.length >= 8) return
        if (values.value.tags.includes(normalized)) {
            toast.add({
                id: 'tag-duplicate',
                icon: 'mingcute:close-line',
                title: t('setup.compose.tagDuplicate'),
                color: 'warning',
            })
            return
        }
        setTags([...values.value.tags, normalized])
    }
    const removeTag = (tag: string) => setTags(values.value.tags.filter((c) => c !== tag))
    const addCoauthor = (user: ComposeUser) => {
        if (
            !user?.username ||
            values.value.coauthors.length >= 8 ||
            values.value.coauthors.some(({ userId }) => userId === user.id)
        )
            return
        userEntities.value = { ...userEntities.value, [user.id]: user }
        updateCoauthors([
            ...values.value.coauthors,
            { userId: user.id, username: user.username, note: '' },
        ])
    }
    const removeCoauthor = (userId: string) =>
        updateCoauthors(values.value.coauthors.filter((c) => c.userId !== userId))
    const setCoauthors = (next: ComposeCoauthor[]) =>
        updateCoauthors(
            next.slice(0, 8).map(({ userId, username, note }) => ({
                userId,
                username,
                note: note.slice(0, 140),
            })),
        )
    const updateCoauthorNote = (userId: string, note: string) => {
        const clamped = note.slice(0, 140)
        updateCoauthors(
            values.value.coauthors.map((c) => (c.userId === userId ? { ...c, note: clamped } : c)),
        )
    }

    return {
        coauthors,
        addTag,
        removeTag,
        addCoauthor,
        removeCoauthor,
        setCoauthors,
        updateCoauthorNote,
    }
}
