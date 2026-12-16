import { createFeedbackSubmitter } from 'better-feedback/client'
import { z } from 'zod'

type ReportState = { reportReason: string[]; comment?: string }

const useReport = <TData>(
    subject: 'item' | 'setup' | 'user',
    createSubmitter: (client: AppAuthClient) => {
        submit: (data: TData) => Promise<{
            data?: unknown
            error?: { message?: string | null } | null
        }>
    },
    toData: (state: ReportState) => TData,
) => {
    const { t } = useI18n()
    const toast = useActionToast()
    const client = useAuthClient()
    const schema = z
        .object({
            reportReason: z.string().array().min(1, t('reports.validation.selectReason')),
            comment: z.string().optional(),
        })
        .refine((d) => !d.reportReason.includes('other') || Boolean(d.comment?.trim().length), {
            message: t('reports.validation.otherRequiresComment'),
            path: ['comment'],
        })
    const state = reactive<ReportState>({ reportReason: [], comment: '' })
    const submitter = client ? createSubmitter(client) : null

    const submit = async () => {
        try {
            await schema.parseAsync(state)
            await callAuth(
                client,
                () => submitter!.submit(toData(state)),
                'Failed to submit report.',
            )
            toast.success(t('toast.reports.submitted'), {
                description: t('toast.reports.submittedDescription'),
            })
            state.reportReason = []
            state.comment = ''
            return true
        } catch (error) {
            console.error(`Error submitting ${subject} report:`, error)
            toast.error(t('toast.reports.submitFailed'), {
                description:
                    error instanceof z.ZodError
                        ? error.issues.map((e) => e.message).join(', ')
                        : t('toast.reports.unknownError'),
            })
            return false
        }
    }
    return { schema, state, submit }
}

const reasonFlags = <K extends string>(reasons: string[], keys: readonly K[]) =>
    Object.fromEntries(keys.map((k) => [k, reasons.includes(k)])) as Record<K, boolean>

export const useItemReport = (itemId: CatalogItemView['id']) =>
    useReport(
        'item',
        (client) =>
            createFeedbackSubmitter(
                (input: Parameters<AppAuthClient['feedback']['itemReport']['create']>[0]) =>
                    client.feedback.itemReport.create(input),
            ),
        (state) => ({
            catalogItemId: itemId,
            ...reasonFlags(state.reportReason, ['nameError', 'irrelevant', 'other']),
            comment: state.comment || null,
        }),
    )

const contentReasonFlags = (reportReason: string[]) =>
    reasonFlags(reportReason, ['spam', 'hate', 'infringe', 'badImage', 'other'])

export const useSetupReport = (setupId: Setup['id']) =>
    useReport(
        'setup',
        (client) =>
            createFeedbackSubmitter(
                (input: Parameters<AppAuthClient['feedback']['setupReport']['create']>[0]) =>
                    client.feedback.setupReport.create(input),
            ),
        (state) => ({
            setupId,
            ...contentReasonFlags(state.reportReason),
            comment: state.comment || null,
        }),
    )

export const useUserReport = (userId: User['id']) =>
    useReport(
        'user',
        (client) =>
            createFeedbackSubmitter(
                (input: Parameters<AppAuthClient['feedback']['userReport']['create']>[0]) =>
                    client.feedback.userReport.create(input),
            ),
        (state) => ({
            reporteeId: userId,
            ...contentReasonFlags(state.reportReason),
            comment: state.comment || null,
        }),
    )
