interface AppSettings {
    cookiesConsent: boolean
    ownerWarningBannerDismissed: boolean
}

const STORAGE_KEY = 'avatio-settings'

const DEFAULT_SETTINGS = (): AppSettings => ({
    cookiesConsent: false,
    ownerWarningBannerDismissed: false,
})

const parseStoredSettings = (raw: string | null): Partial<AppSettings> => {
    if (!raw) return {}
    try {
        const parsed: unknown = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return {}
        const record = parsed as Record<string, unknown>
        return {
            ...(typeof record.cookiesConsent === 'boolean'
                ? { cookiesConsent: record.cookiesConsent }
                : {}),
            ...(typeof record.ownerWarningBannerDismissed === 'boolean'
                ? { ownerWarningBannerDismissed: record.ownerWarningBannerDismissed }
                : {}),
        }
    } catch {
        return {}
    }
}

const isClient = () => Boolean(import.meta.client || typeof window !== 'undefined')

const persistSettings = (settings: AppSettings) => {
    if (!isClient()) return
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    } catch {
        // Ignore storage quota or private-mode restrictions.
    }
}

const useAppSettings = () => {
    const settings = useState<AppSettings>('avatio-settings', DEFAULT_SETTINGS)
    const hydrated = useState<boolean>('avatio-settings:hydrated', () => false)

    if (isClient() && !hydrated.value) {
        hydrated.value = true
        try {
            const stored = parseStoredSettings(window.localStorage.getItem(STORAGE_KEY))
            settings.value = { ...settings.value, ...stored }
        } catch {
            // Ignore storage access errors.
        }
    }

    const update = (patch: Partial<AppSettings>) => {
        settings.value = { ...settings.value, ...patch }
        persistSettings(settings.value)
    }

    return { settings, update }
}

export const useCookiesConsent = () => {
    const { settings, update } = useAppSettings()
    return {
        consented: computed(() => settings.value.cookiesConsent),
        giveConsent: () => update({ cookiesConsent: true }),
    }
}

export const useOwnerWarningBanner = () => {
    const { settings, update } = useAppSettings()
    return {
        dismissed: computed(() => settings.value.ownerWarningBannerDismissed),
        dismissBanner: () => update({ ownerWarningBannerDismissed: true }),
    }
}
