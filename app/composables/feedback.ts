import { z } from 'zod'

export const useFeedback = () => {
    const route = useRoute()
    const toast = useActionToast()
    const { t } = useI18n()
    const client = useAuthClient()
    const schema = z.object({ comment: z.string() })
    const state = useState<z.infer<typeof schema>>('feedbackState', () => ({ comment: '' }))
    let idempotencyKey = crypto.randomUUID()

    const submit = async () => {
        try {
            await schema.parseAsync(state.value)
            if (!client) throw new Error('Feedback can only be submitted in the browser.')
            const res = await client.contact.feedback.create({
                idempotencyKey,
                data: { comment: state.value.comment, contextPath: route.fullPath },
            })
            if (res.error) throw new Error(res.error.message || 'Failed to submit feedback.')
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
