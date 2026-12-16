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

export const useAgreeTermsModal = defineLazyOverlay(LazyModalAgreeTerms)
export const useLoginModal = defineLazyOverlay(LazyModalLogin)
export const useFeedbackModal = defineLazyOverlay(LazyModalFeedback)
export const usePublishSetupCompleteModal = defineLazyOverlay(LazyModalPublishSetupComplete)
export const useSetupDeleteModal = defineLazyOverlay(LazyModalSetupDelete)
export const useReportSetupModal = definePresetLazyOverlay(LazyModalReport, { type: 'setup' })
export const useReportItemModal = definePresetLazyOverlay(LazyModalReport, { type: 'item' })
export const useReportUserModal = definePresetLazyOverlay(LazyModalReport, { type: 'user' })
export const useImageViewerModal = defineLazyOverlay(LazyImageViewer)
