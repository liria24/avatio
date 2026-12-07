import { z } from 'zod'

type ReportState = { reportReason: string[]; comment?: string }

const useReport = (
    subject: 'item' | 'setup' | 'user',
    submitReport: (state: ReportState, idempotencyKey: string) => Promise<unknown>,
) => {
    const { t } = useI18n()
    const toast = useActionToast()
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
    let idempotencyKey = crypto.randomUUID()

    const submit = async () => {
        try {
            await schema.parseAsync(state)
            await submitReport(state, idempotencyKey)
            toast.success(t('toast.reports.submitted'), {
                description: t('toast.reports.submittedDescription'),
            })
            state.reportReason = []
            state.comment = ''
            idempotencyKey = crypto.randomUUID()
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
    useReport('item', (state, idempotencyKey) =>
        $fetch('/api/reports/item', {
            method: 'POST',
            headers: { 'Idempotency-Key': idempotencyKey },
            body: {
                itemId,
                ...reasonFlags(state.reportReason, ['nameError', 'irrelevant', 'other']),
                comment: state.comment,
            },
        }),
    )

const useContentReport = (subject: 'setup' | 'user', id: string) =>
    useReport(subject, (state, idempotencyKey) =>
        $fetch(`/api/reports/${subject}`, {
            method: 'POST',
            headers: { 'Idempotency-Key': idempotencyKey },
            body: {
                ...(subject === 'setup' ? { setupId: id } : { reporteeId: id }),
                ...reasonFlags(state.reportReason, [
                    'spam',
                    'hate',
                    'infringe',
                    'badImage',
                    'other',
                ]),
                comment: state.comment,
            },
        }),
    )

export const useSetupReport = (setupId: Setup['id']) => useContentReport('setup', setupId)
export const useUserReport = (userId: User['id']) => useContentReport('user', userId)
