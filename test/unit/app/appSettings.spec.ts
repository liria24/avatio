import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { computed, ref, type Ref } from 'vue'

import { useCookiesConsent, useOwnerWarningBanner } from '../../../app/composables/appSettings'

const installStateStore = () => {
    const store = new Map<string, Ref<unknown>>()
    vi.stubGlobal('computed', computed)
    vi.stubGlobal('useState', <T>(key: string, init: () => T): Ref<T> => {
        if (!store.has(key)) store.set(key, ref(init()) as Ref<unknown>)
        return store.get(key) as Ref<T>
    })
    return store
}

describe('useAppSettings SSR isolation and client persistence', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('isolates settings state per SSR request without sharing a module singleton', () => {
        installStateStore()
        const reqA = useCookiesConsent()
        const bannerA = useOwnerWarningBanner()
        reqA.giveConsent()
        bannerA.dismissBanner()
        expect([reqA.consented.value, bannerA.dismissed.value]).toEqual([true, true])

        installStateStore()
        const reqB = useCookiesConsent()
        const bannerB = useOwnerWarningBanner()
        expect([reqB.consented.value, bannerB.dismissed.value]).toEqual([false, false])
    })

    it('hydrates and persists settings via localStorage in client environments', () => {
        const storage = new Map<string, string>()
        installStateStore()
        vi.stubGlobal('window', {
            localStorage: {
                getItem: (key: string) => storage.get(key) ?? null,
                setItem: (key: string, val: string) => void storage.set(key, val),
            },
        })

        const consent = useCookiesConsent()
        const banner = useOwnerWarningBanner()
        expect([consent.consented.value, banner.dismissed.value]).toEqual([false, false])

        consent.giveConsent()
        expect(JSON.parse(storage.get('avatio-settings') ?? '{}')).toEqual({
            cookiesConsent: true,
            ownerWarningBannerDismissed: false,
        })

        installStateStore()
        expect([
            useCookiesConsent().consented.value,
            useOwnerWarningBanner().dismissed.value,
        ]).toEqual([true, false])
    })
})
