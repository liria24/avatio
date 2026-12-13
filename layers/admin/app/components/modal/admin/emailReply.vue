<script lang="ts" setup>
import { z } from 'zod'

const props = defineProps<{ email: Email }>()
const emit = defineEmits(['close'])
const toast = useToast()

const hasSenderMismatch = computed(() =>
    Boolean(
        props.email.envelopeFrom &&
        props.email.envelopeFrom.toLowerCase() !== props.email.fromAddress.toLowerCase(),
    ),
)

const schema = z.object({
    text: z.string().trim().min(1, 'Message is required').max(10000, 'Message is too long'),
})
const state = reactive({ text: '', confirmSpoofedSender: false })
const sending = ref(false)
const formId = useId()

const subject = computed(() => {
    const v = props.email.subject || '(no subject)'
    return v.toLowerCase().startsWith('re:') ? v : `Re: ${v}`
})
const recipient = computed(() =>
    props.email.fromName
        ? `${props.email.fromName} <${props.email.fromAddress}>`
        : props.email.fromAddress,
)

const send = async () => {
    if (hasSenderMismatch.value && !state.confirmSpoofedSender) {
        toast.add({
            title: 'Please confirm replying to mismatched sender',
            color: 'warning',
        })
        return
    }
    sending.value = true
    try {
        await $fetch(`/api/admin/emails/${props.email.id}/reply`, {
            method: 'POST',
            body: {
                text: state.text,
                ...(hasSenderMismatch.value
                    ? { confirmSpoofedSender: state.confirmSpoofedSender }
                    : {}),
            },
        })
        toast.add({ title: 'Reply sent', color: 'success' })
        emit('close')
    } catch {
        toast.add({ title: 'Failed to send reply', color: 'error' })
    } finally {
        sending.value = false
    }
}
</script>

<template>
    <UModal title="Reply" :ui="{ footer: 'justify-end' }">
        <template #body>
            <UForm :id="formId" :state :schema class="flex flex-col gap-4" @submit="send">
                <UAlert
                    v-if="hasSenderMismatch"
                    color="warning"
                    variant="subtle"
                    icon="mingcute:alert-fill"
                    title="Envelope sender differs from From header"
                    :description="`From: ${email.fromAddress} / Envelope-From: ${email.envelopeFrom}`"
                />
                <div class="text-muted flex flex-col gap-1 text-sm">
                    <p class="truncate"><span class="font-medium">To:</span> {{ recipient }}</p>
                    <p class="truncate"><span class="font-medium">Subject:</span> {{ subject }}</p>
                </div>
                <UCheckbox
                    v-if="hasSenderMismatch"
                    v-model="state.confirmSpoofedSender"
                    :label="`I confirm replying to ${email.fromAddress}`"
                />
                <UFormField name="text" label="Message" required>
                    <UTextarea
                        v-model="state.text"
                        autoresize
                        :rows="8"
                        :maxrows="16"
                        class="w-full"
                        placeholder="Write a plain text reply..."
                    />
                </UFormField>
            </UForm>
        </template>
        <template #footer>
            <UButton
                label="Cancel"
                color="neutral"
                variant="outline"
                :disabled="sending"
                @click="emit('close')"
            />
            <UButton
                label="Send"
                icon="mingcute:send-fill"
                type="submit"
                :form="formId"
                :loading="sending"
                :disabled="hasSenderMismatch && !state.confirmSpoofedSender"
            />
        </template>
    </UModal>
</template>
