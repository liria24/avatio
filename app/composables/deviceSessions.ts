import type { AuthSession, AuthUser } from '#nuxt-better-auth'

export interface DeviceSession {
    session: AuthSession
    user: AuthUser
}

const normalizeDeviceSessions = (sessions: DeviceSession[] | null | undefined) =>
    Array.isArray(sessions)
        ? sessions.map((e) => ({
              ...e,
              session: {
                  ...e.session,
                  createdAt: new Date(e.session.createdAt),
                  updatedAt: new Date(e.session.updatedAt),
                  expiresAt: new Date(e.session.expiresAt),
              },
              user: {
                  ...e.user,
                  createdAt: new Date(e.user.createdAt),
                  updatedAt: new Date(e.user.updatedAt),
              },
          }))
        : []

export const useDeviceSessions = () => {
    const client = useAuthClient()
    const { user } = useUserSession()
    const requestFetch = useRequestFetch()
    const switching = useState('auth:device-session-switching', () => false)
    const asyncData = useAsyncData<DeviceSession[]>(
        computed(() => `auth:device-sessions:${user.value?.id ?? 'anon'}`),
        async () => {
            if (!user.value?.id) return []
            const raw = await requestFetch<DeviceSession[] | null>('/api/users/me/sessions').catch(
                () => null,
            )
            return normalizeDeviceSessions(raw)
        },
        { immediate: false },
    )
    const requireClient = () => {
        if (!client) throw new Error('Device session actions are only available in the browser.')
        return client
    }

    return {
        data: asyncData.data,
        error: asyncData.error,
        status: asyncData.status,
        pending: asyncData.pending,
        clear: asyncData.clear,
        execute: asyncData.execute,
        refresh: asyncData.refresh,
        load: async () =>
            asyncData.status.value === 'idle' ? asyncData.execute() : asyncData.refresh(),
        switching: readonly(switching),
        switchAccount: async (target: DeviceSession) => {
            if (switching.value || target.user.id === user.value?.id) return
            switching.value = true
            try {
                const result = await requireClient().multiSession.setActive({
                    sessionToken: target.session.token,
                })
                if (result.error) throw new Error(result.error.message)
                reloadNuxtApp({ force: true })
            } catch (error) {
                switching.value = false
                throw error
            }
        },
        revokeOtherSessions: async () => {
            await requireClient().revokeOtherSessions()
            await asyncData.refresh()
        },
    }
}
