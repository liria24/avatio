import { z } from 'zod'

type ReportState = { reportReason: string[]; comment?: string }
type AuthClient = NonNullable<ReturnType<typeof useAuthClient>>

const useReport = (
    subject: 'item' | 'setup' | 'user',
    submitReport: (
        client: AuthClient,
        state: ReportState,
        idempotencyKey: string,
    ) => Promise<{ error: { message?: string } | null }>,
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
    let idempotencyKey = crypto.randomUUID()

    const submit = async () => {
        try {
            await schema.parseAsync(state)
            if (!client) throw new Error('Reports can only be submitted in the browser.')
            const res = await submitReport(client, state, idempotencyKey)
            if (res.error) throw new Error(res.error.message || 'Failed to submit report.')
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
    useReport('item', (client, state, idempotencyKey) =>
        client.contact.itemReport.create({
            idempotencyKey,
            data: {
                catalogItemId: itemId,
                ...reasonFlags(state.reportReason, ['nameError', 'irrelevant', 'other']),
                comment: state.comment || null,
            },
        }),
    )

const useContentReport = (subject: 'setup' | 'user', id: string) =>
    useReport(subject, (client, state, idempotencyKey) => {
        const flags = reasonFlags(state.reportReason, [
            'spam',
            'hate',
            'infringe',
            'badImage',
            'other',
        ])
        const comment = state.comment || null
        if (subject === 'setup')
            return client.contact.setupReport.create({
                idempotencyKey,
                data: { setupId: id, ...flags, comment },
            })
        return client.contact.userReport.create({
            idempotencyKey,
            data: { reporteeId: id, ...flags, comment },
        })
    })

export const useSetupReport = (setupId: Setup['id']) => useContentReport('setup', setupId)
export const useUserReport = (userId: User['id']) => useContentReport('user', userId)
