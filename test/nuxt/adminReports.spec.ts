import { mockNuxtImport, mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import AdminReportsPage from '~~/layers/admin/app/pages/admin/reports.vue'

import { paginationMeta } from '../helpers/vueStubs'

const mocks = vi.hoisted(() => ({
    resolveReport: vi.fn(),
    unbanUser: vi.fn(),
    banOpen: vi.fn(),
    hideOpen: vi.fn(),
    unhideOpen: vi.fn(),
    changeNameOpen: vi.fn(),
    user: { value: { id: 'admin-user', role: 'admin' } },
}))

mockNuxtImport('useAdmin', () => () => ({
    resolveReport: mocks.resolveReport,
    unbanUser: mocks.unbanUser,
}))
mockNuxtImport('useBanUserModal', () => () => ({ open: mocks.banOpen }))
mockNuxtImport('useSetupHideModal', () => () => ({ open: mocks.hideOpen }))
mockNuxtImport('useSetupUnhideModal', () => () => ({ open: mocks.unhideOpen }))
mockNuxtImport('useChangeItemNiceNameModal', () => () => ({ open: mocks.changeNameOpen }))
mockNuxtImport('useUserSession', () => () => ({ user: mocks.user }))
mockNuxtImport('useI18n', () => () => ({ t: (k: string) => k, locale: ref('ja') }))

const requests: Array<{ type: 'user' | 'setup' | 'item'; query: URLSearchParams }> = []
let responseMode: 'data' | 'empty' | 'error' = 'data'
const userReport = {
    id: '12',
    revision: 0,
    count: 45,
    createdAt: '2026-09-20T00:00:00.000Z',
    spam: true,
    hate: false,
    infringe: false,
    badImage: false,
    other: false,
    comment: 'Reported comment',
    state: 'open' as const,
    reportee: {
        id: 'reported-user',
        username: 'reported',
        name: 'Reported user',
        image: null,
        banned: false,
    },
    reporter: { id: 'reporter-user', username: 'reporter', name: 'Reporter', image: null },
}
const reports = {
    user: userReport,
    setup: {
        ...userReport,
        setup: { id: 'setup-id', name: 'Reported setup', hidAt: null, images: [] },
    },
    item: {
        ...userReport,
        nameError: true,
        irrelevant: false,
        item: {
            id: 'item-id',
            name: 'Reported item',
            displayNameOverride: null,
            primarySource: null,
            image: null,
            category: 'other',
        },
    },
}

for (const type of ['user', 'setup', 'item'] as const)
    registerEndpoint(`/api/admin/reports/${type}`, {
        method: 'GET',
        handler: (event) => {
            const url = new URL(event.node?.req.url ?? '/', 'http://localhost')
            requests.push({ type, query: new URLSearchParams(url.searchParams) })
            if (responseMode === 'error') throw new Error('Temporary failure')
            return {
                data: responseMode === 'data' ? [reports[type]] : [],
                pagination: paginationMeta(
                    Number(url.searchParams.get('page') ?? 1),
                    20,
                    responseMode === 'data' ? 45 : 0,
                ),
            }
        },
    })

describe('Admin reports UI', () => {
    beforeEach(() => {
        clearNuxtData()
        responseMode = 'data'
        requests.length = 0
        vi.clearAllMocks()
    })

    it('does not fetch a report tab on focus; activation updates the URL and named panel', async () => {
        const wrapper = await mountSuspended(AdminReportsPage, {
            route: '/',
            attachTo: document.body,
        })
        await vi.waitFor(() => expect(requests).toHaveLength(1))
        const tabs = wrapper.findAll('[role="tab"]')
        await tabs[1]!.trigger('focus')
        await nextTick()
        expect([requests.length, tabs[0]!.attributes('aria-selected')]).toEqual([1, 'true'])
        await tabs[1]!.trigger('keydown', { key: 'Enter' })
        await vi.waitFor(() => expect(requests.at(-1)?.type).toBe('setup'))
        await vi.waitFor(() => expect(useRouter().currentRoute.value.query.tab).toBe('setup'))
        expect(wrapper.get('[role="tabpanel"]').attributes('aria-labelledby')).toBe(
            'report-tab-setup',
        )
        await navigateTo('/?tab=item')
        await vi.waitFor(() => expect(tabs[2]!.attributes('aria-selected')).toBe('true'))
        wrapper.unmount()
    })

    it.each([
        ['user', 'Reported user', 'spam', 'malicious'],
        ['setup', 'Reported setup', 'spam', 'extreme'],
        ['item', 'Reported item', 'wrongName', 'unrelated'],
    ])('renders %s reasons and its action menu', async (tab, name, reason, absentReason) => {
        const wrapper = await mountSuspended(AdminReportsPage, {
            route: `/?tab=${tab}`,
            global: { mocks: { $t: (k: string) => k } },
        })
        try {
            expect(wrapper.text()).toContain(name)
            expect(wrapper.text()).toContain(`admin.reports.${tab}.reasons.${reason}`)
            expect(wrapper.text()).not.toContain(`admin.reports.${tab}.reasons.${absentReason}`)
            expect(wrapper.find('button[aria-label="admin.reports.actions.label"]').exists()).toBe(
                true,
            )
        } finally {
            wrapper.unmount()
        }
    })

    it('syncs filters, pagination, empty, and retryable error states', async () => {
        const wrapper = await mountSuspended(AdminReportsPage, {
            route: '/?status=closed&sort=asc&page=2',
        })
        expect([requests.length, requests[0]?.type]).toEqual([1, 'user'])
        expect(Object.fromEntries(requests[0]?.query ?? [])).toMatchObject({
            status: 'closed',
            sort: 'asc',
            page: '2',
            limit: '20',
        })
        expect(wrapper.find('[data-testid="report-pagination"]').exists()).toBe(true)
        await navigateTo('/?status=all&sort=asc&page=2')
        await vi.waitFor(() =>
            expect(Object.fromEntries(requests.at(-1)?.query ?? [])).toMatchObject({
                status: 'all',
                sort: 'asc',
                page: '1',
            }),
        )
        await navigateTo('/?tab=setup&status=all&sort=asc&page=2')
        await vi.waitFor(() =>
            expect([requests.at(-1)?.type, requests.at(-1)?.query.get('page')]).toEqual([
                'setup',
                '1',
            ]),
        )
        wrapper.setupState.page.value = 2
        await nextTick()
        await vi.waitFor(() => expect(requests.at(-1)?.query.get('page')).toBe('2'))
        await vi.waitFor(() => expect(wrapper.setupState.isPending.value).toBe(false))
        for (const mode of ['empty', 'error'] as const) {
            responseMode = mode
            await wrapper.setupState.refresh()
            await vi.waitFor(() =>
                expect(wrapper.find(`[data-testid="report-${mode}"]`).exists()).toBe(true),
            )
        }
        wrapper.unmount()
    })

    it('reuses moderation actions without resolving the report', async () => {
        const wrapper = await mountSuspended(AdminReportsPage, { route: '/' })
        const onSuccess = expect.any(Function)
        const s = wrapper.setupState
        const cases: [() => void, ReturnType<typeof vi.fn>, Record<string, unknown>][] = [
            [
                () => s.userReportActions(userReport)[1][0].onSelect(),
                mocks.banOpen,
                { userId: 'reported-user', username: 'reported' },
            ],
            [
                () =>
                    s
                        .userReportActions({
                            ...userReport,
                            reportee: { ...userReport.reportee, banned: true },
                        })[1][0]
                        .onSelect(),
                mocks.unbanUser,
                { userId: 'reported-user' },
            ],
            [
                () =>
                    s
                        .setupReportActions({ setup: { id: 'setup-id', hidAt: null } })[1][0]
                        .onSelect(),
                mocks.hideOpen,
                { setupId: 'setup-id' },
            ],
            [
                () =>
                    s
                        .setupReportActions({
                            setup: { id: 'hidden-setup-id', hidAt: '2026-09-20T00:00:00.000Z' },
                        })[1][0]
                        .onSelect(),
                mocks.unhideOpen,
                { setupId: 'hidden-setup-id' },
            ],
            [
                () =>
                    s
                        .itemReportActions({
                            item: {
                                id: 'item-id',
                                displayNameOverride: 'Current',
                                primarySource: null,
                            },
                        })[1][0]
                        .onSelect(),
                mocks.changeNameOpen,
                { itemId: 'item-id' },
            ],
        ]
        for (const [trigger, mock, expected] of cases) {
            trigger()
            expect(mock).toHaveBeenCalledWith(expect.objectContaining({ ...expected, onSuccess }))
        }
        const count = requests.length
        mocks.banOpen.mock.calls[0]?.[0].onSuccess()
        await vi.waitFor(() => expect(requests.length).toBeGreaterThan(count))
        expect(mocks.resolveReport).not.toHaveBeenCalled()
        s.page.value = 2
        await nextTick()
        s.resolve(userReport.id, userReport.revision, true)
        expect(mocks.resolveReport).toHaveBeenCalledWith(
            expect.objectContaining({
                id: userReport.id,
                revision: userReport.revision,
                isResolved: true,
            }),
        )
        mocks.resolveReport.mock.calls.at(-1)?.[0].onSuccess()
        expect(s.page.value).toBe(1)
        wrapper.unmount()
    })
})
