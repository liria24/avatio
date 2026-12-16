<script lang="ts" setup>
import type { LegalDocument } from '@avatio/core/legal'
import type { AvatioContentPage } from '@avatio/nuxt/runtime/content'

const { documents } = defineProps<{
    documents: { document: LegalDocument; agreement: 'initial' | 'updated' }[]
}>()
const emit = defineEmits(['close'])

const { t, locale } = useI18n()
const { agree } = useTermsAgreement()
const requestFetch = useRequestFetch()
const isAgreeing = ref(false)
const failure = ref(false)

const documentIds = computed(() => documents.map(({ document }) => document))
const needsTerms = computed(() => documentIds.value.includes('terms'))
const needsPrivacy = computed(() => documentIds.value.includes('privacy-policy'))
const hasInitial = computed(() => documents.some(({ agreement }) => agreement === 'initial'))
const hasUpdated = computed(() => documents.some(({ agreement }) => agreement === 'updated'))

const {
    data: pages,
    error,
    status,
    refresh,
} = useAsyncData(
    () => `legal-review:${locale.value}:${documentIds.value.join(',')}`,
    () =>
        Promise.all(
            documentIds.value.map(async (document) => ({
                document,
                page: await requestFetch<AvatioContentPage>(`/api/avatio/content/${document}`, {
                    query: { locale: locale.value },
                    cache: 'no-store',
                }),
            })),
        ),
    {
        getCachedData: (key, nuxtApp, { cause }) =>
            cause === 'initial' && nuxtApp.isHydrating ? nuxtApp.payload.data[key] : undefined,
    },
)

const copyFor = (kind: 'title' | 'description') => {
    if (hasInitial.value && hasUpdated.value) return t(`modal.agreeTerms.mixed.${kind}`)
    if (hasInitial.value) return t(`modal.agreeTerms.initial.${kind}`)
    const scope =
        needsTerms.value && needsPrivacy.value ? 'both' : needsPrivacy.value ? 'privacy' : 'terms'
    return t(`modal.agreeTerms.${kind}.${scope}`)
}
const title = computed(() => copyFor('title'))
const description = computed(() => copyFor('description'))
const intro = computed(() =>
    t(hasInitial.value ? 'modal.agreeTerms.initial.intro' : 'modal.agreeTerms.intro'),
)
const reviewLinks = computed(() =>
    [
        needsTerms.value && { path: '/terms', label: t('modal.agreeTerms.reviewTerms') },
        needsPrivacy.value && {
            path: '/privacy-policy',
            label: t('modal.agreeTerms.reviewPrivacy'),
        },
    ].filter((l): l is { path: string; label: string } => Boolean(l)),
)

const agreeAndClose = async () => {
    isAgreeing.value = true
    failure.value = false
    try {
        if (!pages.value?.length) return
        await agree(
            pages.value.map(({ document, page }) => ({
                document,
                version: page.frontmatter.version ?? '',
                sourceRevision: page.source.sourceRevision,
            })),
        )
        emit('close')
    } catch (err) {
        console.error('Failed to update terms agreement:', err)
        failure.value = true
        await refresh()
    } finally {
        isAgreeing.value = false
    }
}
</script>

<template>
    <UModal
        :title
        :close="false"
        :dismissible="false"
        :ui="{ ...MODAL_DIALOG_UI, body: 'p-4 sm:p-4 flex flex-col items-start gap-3' }"
    >
        <template #body>
            <p class="text-toned text-sm">{{ intro }}<br />{{ description }}</p>
            <UButton
                v-for="link in reviewLinks"
                :key="link.path"
                :to="$localePath({ path: link.path })"
                target="_blank"
                :label="link.label"
                variant="link"
                color="neutral"
                class="p-0"
            />
            <UAlert v-if="error || failure" :title="$t('content.loadError')" color="error" />
            <UButton v-if="error" :label="$t('content.retry')" @click="refresh()" />
            <div class="max-h-72 w-full overflow-y-auto">
                <details v-for="{ document, page } in pages" :key="document" class="py-2">
                    <summary class="cursor-pointer font-medium">
                        {{ page.frontmatter.title }} · {{ page.frontmatter.version }}
                    </summary>
                    <p v-if="page.isFallback" class="text-muted my-2 text-sm">
                        {{ $t('content.fallbackDescription') }}
                    </p>
                    <MarkdownDocument :value="page.document" class="sentence text-sm" />
                </details>
            </div>
        </template>
        <template #footer>
            <UButton
                :label="$t('modal.agreeTerms.agree')"
                color="neutral"
                size="lg"
                block
                :loading="isAgreeing"
                :disabled="status !== 'success' || !pages?.length || !!error"
                @click="agreeAndClose"
            />
        </template>
    </UModal>
</template>
