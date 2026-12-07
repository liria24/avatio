import type { RemovableRef } from '@vueuse/core'

interface AppSettings {
    cookiesConsent: boolean
    ownerWarningBannerDismissed?: boolean
}

let settingsRef: RemovableRef<AppSettings> | null = null
const useAppSettings = () =>
    (settingsRef ??= useLocalStorage<AppSettings>(
        'avatio-settings',
        { cookiesConsent: false, ownerWarningBannerDismissed: false },
        { mergeDefaults: true },
    ))

export const useCookiesConsent = () => {
    const settings = useAppSettings()
    return {
        consented: computed(() => settings.value.cookiesConsent),
        giveConsent: () => (settings.value.cookiesConsent = true),
    }
}

export const useOwnerWarningBanner = () => {
    const settings = useAppSettings()
    return {
        dismissed: computed(() => settings.value.ownerWarningBannerDismissed),
        dismissBanner: () => (settings.value.ownerWarningBannerDismissed = true),
    }
}
