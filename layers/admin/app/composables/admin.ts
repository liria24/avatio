import type { AppConfig, WritableAppConfig } from '@avatio/core/contracts'

export const useAdmin = () => {
    const { t } = useI18n()
    const toast = useToast()
    const client = useAuthClient()
    const requireClient = () => {
        if (!client) throw new Error('Admin actions are only available in the browser.')
        return client
    }

    const defineAction =
        <T extends object>(cfg: {
            url: (p: T) => string
            method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
            body?: (p: T) => Record<string, unknown>
            headers?: (p: T) => Record<string, string>
            ok?: string | ((p: T) => string)
            err: string
            log: string
            summary?: boolean
        }) =>
        async (params: T & { onSuccess?: () => void }) => {
            await $fetch(cfg.url(params as T), {
                method: cfg.method ?? 'PATCH',
                body: cfg.body?.(params as T),
                headers: cfg.headers?.(params as T),
                onResponse({ response }) {
                    if (!response.ok) return
                    if (cfg.ok)
                        toast.add({
                            title: typeof cfg.ok === 'function' ? cfg.ok(params as T) : cfg.ok,
                            color: 'success',
                        })
                    if (cfg.summary) void refreshNuxtData('admin-summary')
                    params.onSuccess?.()
                },
                onResponseError({ error }) {
                    console.error(cfg.log, error)
                    toast.add({ title: cfg.err, color: 'error' })
                },
            })
        }

    const contactTransition =
        <T extends { onSuccess?: () => void }>(cfg: {
            run: (p: T) => Promise<{ error: { message?: string } | null }>
            ok: string | ((p: T) => string)
            err: string
            log: string
            summary?: boolean
        }) =>
        async (params: T) => {
            try {
                const res = await cfg.run(params)
                if (res.error) throw new Error(res.error.message || cfg.err)
                toast.add({
                    title: typeof cfg.ok === 'function' ? cfg.ok(params) : cfg.ok,
                    color: 'success',
                })
                if (cfg.summary) void refreshNuxtData('admin-summary')
                params.onSuccess?.()
            } catch (error) {
                console.error(cfg.log, error)
                toast.add({ title: cfg.err, color: 'error' })
            }
        }

    const feedbackAction = (isClosed: boolean) =>
        contactTransition<{ feedbackId: string; revision: number; onSuccess?: () => void }>({
            run: ({ feedbackId, revision }) =>
                requireClient().contact.feedback.transition({
                    id: feedbackId,
                    revision,
                    state: isClosed ? 'closed' : 'open',
                }),
            summary: true,
            ok: t(isClosed ? 'toast.admin.feedbackClosed' : 'toast.admin.feedbackOpened'),
            err: t(isClosed ? 'toast.admin.feedbackCloseFailed' : 'toast.admin.feedbackOpenFailed'),
            log: `Error ${isClosed ? 'closing' : 'opening'} feedback:`,
        })

    return {
        resolveReport: contactTransition<{
            type: 'setup' | 'user' | 'item'
            id: string
            revision: number
            isResolved?: boolean
            onSuccess?: () => void
        }>({
            run: ({ type, id, revision, isResolved }) => {
                const c = requireClient().contact
                const state = (isResolved ?? true) ? ('resolved' as const) : ('open' as const)
                if (type === 'item') return c.itemReport.transition({ id, revision, state })
                if (type === 'setup') return c.setupReport.transition({ id, revision, state })
                return c.userReport.transition({ id, revision, state })
            },
            summary: true,
            ok: ({ isResolved }) =>
                t(
                    (isResolved ?? true)
                        ? 'toast.admin.reportResolved'
                        : 'toast.admin.reportUnresolved',
                ),
            err: t('toast.admin.error'),
            log: 'Error resolving report:',
        }),
        unbanUser: defineAction<{ userId: string }>({
            url: ({ userId }) => `/api/admin/user/${userId}`,
            body: () => ({ ban: false }),
            ok: t('toast.admin.userUnbanned'),
            err: t('toast.admin.userUnbanFailed'),
            log: 'Error unbanning user:',
        }),
        closeFeedback: feedbackAction(true),
        openFeedback: feedbackAction(false),
        hideSetup: defineAction<{ setupId: Setup['id']; hideReason?: string }>({
            url: ({ setupId }) => `/api/admin/setups/${setupId}`,
            body: ({ hideReason }) => ({
                hide: true,
                hideReason: hideReason?.length ? hideReason : undefined,
            }),
            ok: t('toast.admin.setupHidden'),
            err: t('toast.admin.setupHideFailed'),
            log: 'Error hiding setup:',
        }),
        unhideSetup: defineAction<{ setupId: Setup['id'] }>({
            url: ({ setupId }) => `/api/admin/setups/${setupId}`,
            body: () => ({ hide: false }),
            ok: t('toast.admin.setupUnhidden'),
            err: t('toast.admin.setupUnhideFailed'),
            log: 'Error unhiding setup:',
        }),
        saveAppConfig: async (config: WritableAppConfig): Promise<AppConfig | null> => {
            try {
                const res = await $fetch<AppConfig>('/api/admin/config', {
                    method: 'PUT',
                    body: config,
                })
                toast.add({ title: t('toast.admin.configSaved'), color: 'success' })
                return res
            } catch (error) {
                console.error('Error saving app config:', error)
                toast.add({ title: t('toast.admin.configSaveFailed'), color: 'error' })
                return null
            }
        },
        changeItemNiceName: defineAction<{ itemId: string; displayNameOverride: string }>({
            url: ({ itemId }) => `/api/admin/items/${itemId}`,
            method: 'PUT',
            body: ({ displayNameOverride }) => ({ displayNameOverride }),
            ok: t('toast.admin.itemNiceNameChanged'),
            err: t('toast.admin.itemNiceNameChangeFailed'),
            log: 'Error changing item nice name:',
        }),
        banUserWithReason: defineAction<{
            userId: string
            banReason: string
            banExpiresIn?: number
        }>({
            url: ({ userId }) => `/api/admin/user/${userId}`,
            body: ({ banReason, banExpiresIn }) => ({ ban: true, banReason, banExpiresIn }),
            ok: t('toast.admin.userBanned'),
            err: t('toast.admin.userBanFailed'),
            log: 'Error banning user:',
        }),
        createChangelog: defineAction<{ title: string; markdown: string; idempotencyKey: string }>({
            url: () => '/api/admin/changelogs',
            method: 'POST',
            body: ({ title, markdown }) => ({ title, markdown }),
            headers: ({ idempotencyKey }) => ({ 'Idempotency-Key': idempotencyKey }),
            ok: t('toast.admin.changelogCreated'),
            err: t('toast.admin.changelogCreateFailed'),
            log: 'Error creating changelog:',
        }),
        getSummary: () => useFetch('/api/admin/summary', { key: 'admin-summary', dedupe: 'defer' }),
    }
}
