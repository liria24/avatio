import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it } from 'vite-plus/test'

import UserBadges from '~/components/userBadges.vue'

import { tooltipStub } from '../helpers/vueStubs'

mockNuxtImport('useBadges', () => () => ({
    badgeDefinitions: computed(() => ({
        developer: { icon: 'fluent-color:code-block-24', iconScale: 1.2, label: 'Developer' },
        contributor: {
            icon: 'fluent-color:animal-paw-print-24',
            iconScale: 1,
            label: 'Contributor',
        },
    })),
}))

describe('UserBadges', () => {
    it('renders nothing when badges is empty', async () => {
        const wrapper = await mountSuspended(UserBadges, { props: { badges: [] } })
        expect(wrapper.find('div').exists()).toBe(false)
    })

    it.each([
        ['developer', 'fluent-color:code-block-24', 'fluent-color:animal-paw-print-24'],
        ['contributor', 'fluent-color:animal-paw-print-24', 'fluent-color:code-block-24'],
    ] as const)('renders only the %s icon', async (badge, expected, absent) => {
        const wrapper = await mountSuspended(UserBadges, {
            props: { badges: [{ badge }] },
            global: { stubs: { UTooltip: tooltipStub } },
        })
        expect(wrapper.html()).toContain(expected)
        expect(wrapper.html()).not.toContain(absent)
    })
})
