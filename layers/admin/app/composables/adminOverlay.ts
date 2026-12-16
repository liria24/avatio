import {
    LazyModalAdminBanUser,
    LazyModalAdminChangeItemNiceName,
    LazyModalAdminEmailDetail,
    LazyModalAdminEmailReply,
    LazyModalSetupVisibility,
} from '#components'

export const useSetupHideModal = definePresetLazyOverlay(LazyModalSetupVisibility, {
    mode: 'hide',
})
export const useSetupUnhideModal = definePresetLazyOverlay(LazyModalSetupVisibility, {
    mode: 'unhide',
})
export const useBanUserModal = defineLazyOverlay(LazyModalAdminBanUser)
export const useChangeItemNiceNameModal = defineLazyOverlay(LazyModalAdminChangeItemNiceName)
export const useEmailDetailSlideover = defineLazyOverlay(LazyModalAdminEmailDetail)
export const useEmailReplyModal = defineLazyOverlay(LazyModalAdminEmailReply)
