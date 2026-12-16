<script lang="ts" setup>
const props = defineProps<{ email: Email; onArchive?: (id: number) => void }>()
const emit = defineEmits(['close'])

const { data: body, status } = useLazyFetch(`/api/admin/emails/${props.email.id}/body`)
const emailReplyModal = useEmailReplyModal()
const archiving = ref(false)

const hasSenderMismatch = computed(() =>
    Boolean(
        props.email.envelopeFrom &&
        props.email.envelopeFrom.toLowerCase() !== props.email.fromAddress.toLowerCase(),
    ),
)
const hasAuthFailure = computed(() =>
    Boolean(
        props.email.authResults &&
        /\b(?:spf|dkim|dmarc)=(?:fail|softfail|permerror)/i.test(props.email.authResults),
    ),
)
const htmlSrcdoc = computed(() => {
    if (!body.value?.html) return ''
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';"><style>body{font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;margin:12px;word-break:break-word;color:#18181b;}</style></head><body>${body.value.html}</body></html>`
})

const archive = async () => {
    archiving.value = true
    try {
        await $fetch(`/api/admin/emails/${props.email.id}`, {
            method: 'PATCH',
            body: { isArchived: !props.email.isArchived },
        })
        props.onArchive?.(props.email.id)
        emit('close')
    } finally {
        archiving.value = false
    }
}
const reply = () => emailReplyModal.open({ email: props.email })
</script>

<template>
    <USlideover :ui="{ content: 'p-6' }">
        <template #header>
            <div class="flex min-w-0 flex-1 flex-col gap-1">
                <p class="truncate font-semibold">{{ email.subject ?? '(no subject)' }}</p>
                <div class="text-muted flex flex-col gap-2 text-xs">
                    <span class="min-w-0 grow truncate font-mono">
                        {{
                            email.fromName
                                ? `${email.fromName} <${email.fromAddress}>`
                                : email.fromAddress
                        }}
                    </span>
                    <div v-if="email.envelopeFrom" class="text-muted truncate font-mono text-xs">
                        <span class="font-medium">Envelope-From:</span> {{ email.envelopeFrom }}
                    </div>
                    <div class="text-muted text-xs">
                        <span class="font-medium">To:</span> {{ email.toAddress }}
                    </div>
                    <NuxtTime :datetime="email.receivedAt" locale="ja" class="shrink-0" />
                </div>
            </div>
            <div class="flex items-center gap-1">
                <UButton
                    icon="mingcute:reply-fill"
                    aria-label="Reply"
                    variant="ghost"
                    size="sm"
                    @click="reply()"
                />
                <UButton
                    :loading="archiving"
                    :icon="email.isArchived ? 'mingcute:inbox-2-line' : 'mingcute:archive-line'"
                    :aria-label="email.isArchived ? 'Unarchive' : 'Archive'"
                    variant="ghost"
                    size="sm"
                    @click="archive()"
                />
            </div>
        </template>

        <template #body>
            <div class="flex flex-col gap-3">
                <UAlert
                    v-if="hasSenderMismatch || hasAuthFailure"
                    color="warning"
                    variant="subtle"
                    icon="mingcute:alert-fill"
                    title="Sender authentication warning"
                    :description="
                        [
                            hasSenderMismatch
                                ? `Header From (${email.fromAddress}) differs from Envelope-From (${email.envelopeFrom}).`
                                : null,
                            email.authResults ? `Auth: ${email.authResults}` : null,
                        ]
                            .filter(Boolean)
                            .join(' ')
                    "
                />
                <template v-if="status === 'pending'">
                    <USkeleton
                        v-for="w in ['w-3/4', 'w-full', 'w-2/3', 'w-full', 'w-1/2']"
                        :key="w"
                        class="h-4"
                        :class="w"
                    />
                </template>
                <template v-else-if="body">
                    <iframe
                        v-if="body.html"
                        sandbox=""
                        :srcdoc="htmlSrcdoc"
                        referrerpolicy="no-referrer"
                        title="Email content"
                        class="h-96 w-full rounded-md border border-zinc-200 bg-white dark:border-zinc-800"
                    />
                    <p v-else-if="body.text" class="text-sm whitespace-pre-wrap">{{ body.text }}</p>
                    <p v-else class="text-muted text-sm">(no content)</p>
                    <div
                        v-if="body.attachments?.length"
                        class="text-muted flex items-center gap-1 text-xs"
                    >
                        <Icon name="lucide:paperclip" size="12" />
                        <span
                            >{{ body.attachments.length }} attachment{{
                                body.attachments.length > 1 ? 's' : ''
                            }}</span
                        >
                    </div>
                </template>
            </div>
        </template>

        <template #footer>
            <div class="flex justify-end gap-2">
                <UButton
                    icon="mingcute:reply-fill"
                    label="Reply"
                    color="neutral"
                    @click="reply()"
                />
            </div>
        </template>
    </USlideover>
</template>
