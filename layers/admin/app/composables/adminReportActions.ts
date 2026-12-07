import type { DropdownMenuItem } from '@nuxt/ui'

interface UserTarget {
    reportee: {
        id: string
        username: string
        name: string
        image: string | null
        banned: boolean | null
    }
}
interface SetupTarget {
    setup: { id: string; hidAt: string | Date | null }
}
interface ItemTarget {
    item: {
        id: string
        displayNameOverride?: string | null
        primarySource?: { canonicalUrl?: string } | null
    }
}

export const useAdminReportActions = (onSuccess: () => void) => {
    const { t } = useI18n()
    const { unbanUser } = useAdmin()
    const [banUser, setupHide, setupUnhide, changeItemNiceName, setupPath] = [
        useBanUserModal(),
        useSetupHideModal(),
        useSetupUnhideModal(),
        useChangeItemNiceNameModal(),
        useSetupPath(),
    ]

    return {
        userReportActions: ({ reportee: u }: UserTarget): DropdownMenuItem[][] => [
            [
                {
                    label: t('admin.reports.actions.viewUser'),
                    icon: 'mingcute:user-3-fill',
                    to: `/@${u.username}`,
                    target: '_blank',
                },
            ],
            [
                {
                    label: t(
                        u.banned
                            ? 'admin.reports.actions.unbanUser'
                            : 'admin.reports.actions.banUser',
                    ),
                    icon: u.banned ? 'mingcute:back-fill' : 'mingcute:forbid-circle-fill',
                    onSelect: () =>
                        u.banned
                            ? void unbanUser({ userId: u.id, onSuccess })
                            : void banUser.open({
                                  userId: u.id,
                                  username: u.username,
                                  name: u.name,
                                  image: u.image,
                                  onSuccess,
                              }),
                },
            ],
        ],
        setupReportActions: ({ setup: s }: SetupTarget): DropdownMenuItem[][] => [
            [
                {
                    label: t('admin.reports.actions.viewSetup'),
                    icon: 'mingcute:external-link-line',
                    to: setupPath(s.id),
                    target: '_blank',
                },
            ],
            [
                {
                    label: t(
                        s.hidAt
                            ? 'admin.reports.actions.unhideSetup'
                            : 'admin.reports.actions.hideSetup',
                    ),
                    icon: s.hidAt ? 'mingcute:eye-fill' : 'mingcute:eye-close-line',
                    onSelect: () =>
                        void (s.hidAt ? setupUnhide : setupHide).open({ setupId: s.id, onSuccess }),
                },
            ],
        ],
        itemReportActions: ({ item: i }: ItemTarget): DropdownMenuItem[][] => [
            [
                {
                    label: t('admin.reports.actions.viewSource'),
                    icon: 'mingcute:external-link-line',
                    to: i.primarySource?.canonicalUrl,
                    target: '_blank',
                    disabled: !i.primarySource?.canonicalUrl,
                },
            ],
            [
                {
                    label: t('admin.reports.actions.changeItemName'),
                    icon: 'mingcute:edit-3-line',
                    onSelect: () =>
                        changeItemNiceName.open({
                            itemId: i.id,
                            current: i.displayNameOverride || '',
                            onSuccess,
                        }),
                },
            ],
        ],
    }
}
