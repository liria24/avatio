import {
    LazyImageViewer,
    LazyModalAgreeTerms,
    LazyModalFeedback,
    LazyModalLogin,
    LazyModalPublishSetupComplete,
    LazyModalReport,
    LazyModalSetupDelete,
} from '#components'

export const MODAL_DIALOG_UI = {
    header: 'p-4 sm:p-4 min-h-0',
    body: 'p-4 sm:p-4 scroll-mask-y',
    footer: 'p-4 sm:p-4',
    content: 'max-w-xl p-4 sm:p-8 rounded-2xl divide-y-0',
    close: 'sm:top-6 sm:right-6',
} as const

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

export const useAgreeTermsModal = defineOverlay(LazyModalAgreeTerms)
export const useLoginModal = defineOverlay(LazyModalLogin)
export const useFeedbackModal = defineOverlay(LazyModalFeedback)
export const usePublishSetupCompleteModal = defineOverlay(LazyModalPublishSetupComplete)
export const useSetupDeleteModal = defineOverlay(LazyModalSetupDelete)
export const useReportSetupModal = definePresetOverlay(LazyModalReport, { type: 'setup' })
export const useReportItemModal = definePresetOverlay(LazyModalReport, { type: 'item' })
export const useReportUserModal = definePresetOverlay(LazyModalReport, { type: 'user' })
export const useImageViewerModal = defineOverlay(LazyImageViewer)
