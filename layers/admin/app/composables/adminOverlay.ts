import {
    LazyModalAdminBanUser,
    LazyModalAdminChangeItemNiceName,
    LazyModalAdminEmailDetail,
    LazyModalAdminEmailReply,
    LazyModalSetupVisibility,
} from '#components'

const opts = { destroyOnClose: false } as const
type OverlayOptions = Parameters<ReturnType<typeof useOverlay>['create']>[1]

const defineOverlay =
    <T extends Component>(component: T) =>
    (options?: OverlayOptions) =>
        useOverlay().create(component, { ...opts, ...options })

const definePresetOverlay =
    <T extends Component>(component: T, defaultProps: Record<string, unknown>) =>
    (options?: OverlayOptions) => {
        const instance = useOverlay().create(component, {
            ...opts,
            ...options,
            props: { ...defaultProps, ...((options?.props as Record<string, unknown>) ?? {}) },
        } as OverlayOptions)
        return {
            ...instance,
            open: (props?: Record<string, unknown>) =>
                (
                    instance.open as (
                        p?: Record<string, unknown>,
                    ) => ReturnType<typeof instance.open>
                )({
                    ...defaultProps,
                    ...props,
                }),
        }
    }

export const useSetupHideModal = definePresetOverlay(LazyModalSetupVisibility, { mode: 'hide' })
export const useSetupUnhideModal = definePresetOverlay(LazyModalSetupVisibility, { mode: 'unhide' })
export const useBanUserModal = defineOverlay(LazyModalAdminBanUser)
export const useChangeItemNiceNameModal = defineOverlay(LazyModalAdminChangeItemNiceName)
export const useEmailDetailSlideover = defineOverlay(LazyModalAdminEmailDetail)
export const useEmailReplyModal = defineOverlay(LazyModalAdminEmailReply)
