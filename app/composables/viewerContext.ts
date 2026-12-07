import type { ViewerContext } from '@avatio/core/users'

const defaultPreferences = { showPrivateSetups: true, showNsfw: false } as const

export const useViewerContext = () => {
    const session = useUserSession()
    const settings = useUserSettings({ immediate: session.loggedIn.value })
    watch(session.loggedIn, (loggedIn) => (loggedIn ? void settings.refresh() : settings.clear()))

    const viewer = computed<ViewerContext>(() => {
        const u = session.user.value
        const identity = u ? { id: u.id, role: u.role ?? null, banned: u.banned ?? false } : null
        const s = settings.data.value
        return {
            identity,
            preferences: s
                ? { showPrivateSetups: s.showPrivateSetups, showNsfw: s.showNSFW }
                : defaultPreferences,
            capabilities: {
                administerUsers: identity?.role === 'admin',
                moderateCatalog: identity?.role === 'admin',
            },
        }
    })

    return {
        ...session,
        viewer,
        preferences: computed(() => viewer.value.preferences),
        refreshPreferences: settings.refresh,
    }
}
