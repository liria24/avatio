import { createFeedbackSubmitter } from 'better-feedback/client'
import { z } from 'zod'

export const useFeedback = () => {
    const route = useRoute()
    const toast = useActionToast()
    const { t } = useI18n()
    const client = useAuthClient()
    const schema = z.object({ comment: z.string() })
    const state = useState<z.infer<typeof schema>>('feedbackState', () => ({ comment: '' }))
    const submitter = client
        ? createFeedbackSubmitter(
              (input: Parameters<AppAuthClient['feedback']['feedback']['create']>[0]) =>
                  client.feedback.feedback.create(input),
          )
        : null

    const submit = async () => {
        try {
            await schema.parseAsync(state.value)
            await callAuth(
                client,
                () =>
                    submitter!.submit({
                        comment: state.value.comment,
                        contextPath: route.fullPath,
                    }),
                'Failed to submit feedback.',
            )
            toast.success(t('toast.admin.feedbackSubmitted'), {
                description: t('toast.admin.feedbackSubmittedDescription'),
            })
            state.value.comment = ''
        } catch (error) {
            console.error('Error submitting feedback:', error)
            toast.error(t('toast.admin.feedbackSubmitFailed'))
        }
    }
    return { schema, state, submit }
}
