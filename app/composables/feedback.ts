import { z } from 'zod'

export const useFeedback = () => {
    const route = useRoute()
    const toast = useActionToast()
    const { t } = useI18n()
    const schema = z.object({ comment: z.string() })
    const state = useState<z.infer<typeof schema>>('feedbackState', () => ({ comment: '' }))
    let idempotencyKey = crypto.randomUUID()

    const submit = async () => {
        try {
            await schema.parseAsync(state.value)
            await $fetch('/api/feedbacks', {
                method: 'POST',
                headers: { 'Idempotency-Key': idempotencyKey },
                body: { comment: state.value.comment, contextPath: route.fullPath },
            })
            toast.success(t('toast.admin.feedbackSubmitted'), {
                description: t('toast.admin.feedbackSubmittedDescription'),
            })
            state.value.comment = ''
            idempotencyKey = crypto.randomUUID()
        } catch (error) {
            console.error('Error submitting feedback:', error)
            toast.error(t('toast.admin.feedbackSubmitFailed'))
        }
    }
    return { schema, state, submit }
}
