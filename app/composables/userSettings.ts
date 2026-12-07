import type { z } from 'zod'

export const useUserSettings = (options: { immediate?: boolean } = {}) =>
    useFetch('/api/users/me/settings', {
        key: 'user-settings',
        dedupe: 'defer',
        lazy: false,
        immediate: options.immediate ?? true,
        getCachedData: (key, nuxtApp) => nuxtApp.payload.data[key] ?? nuxtApp.static.data[key],
    })

export const useUserSettingsUpdate = () => ({
    update: (
        body: z.infer<typeof userSettingsUpdateSchema>,
        options?: Omit<Parameters<typeof $fetch<unknown, '/api/users/me/settings'>>[1], 'body'>,
    ) =>
        $fetch('/api/users/me/settings', {
            method: 'PUT',
            ...options,
            body,
            onResponse: () => void refreshNuxtData('user-settings'),
        }),
})
