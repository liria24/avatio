import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import SetupImage from '~/components/setups/image.vue'
import SetupLink from '~/components/setups/link.vue'
import SetupList from '~/components/setups/list.vue'
import { useSetupsList } from '~/composables/setup'
import { useSetupEntrance } from '~/composables/setupEntrance'

import { masonryWallStub, paginationMeta, slotStub, tooltipStub } from '../helpers/vueStubs'

describe('Setup list image loading', () => {
    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    })

    it('opts in explicitly, shares one observer, and consumes entry before animationend or remount', async () => {
        const [observe, disconnect, construct] = [vi.fn(), vi.fn(), vi.fn()]
        let intersect: (entries: { target: Element; isIntersecting: boolean }[]) => void
        vi.stubGlobal(
            'IntersectionObserver',
            class {
                constructor(cb: typeof intersect) {
                    construct()
                    intersect = cb
                }
                observe = observe
                unobserve = vi.fn()
                disconnect = disconnect
            },
        )
        const entrance = useSetupEntrance()
        const pending = entrance.display('latest', true, [])
        entrance.append('latest', ['a', 'b'])
        const setups = [{ id: 'a' }, { id: 'b' }] as ReturnType<
            typeof useSetupsList
        >['setups']['value']
        const stubs = {
            MasonryWall: masonryWallStub,
            SetupsLink: { template: '<a href="#">Setup</a>' },
        }
        const wrapper = await mountSuspended(SetupList, {
            props: { setups, entrance: pending },
            global: { stubs },
        })
        expect(construct).toHaveBeenCalledTimes(1)
        expect(observe).toHaveBeenCalledTimes(2)
        const waiting = wrapper.findAll('.setup-card-waiting')
        expect(waiting).toHaveLength(2)
        intersect!([{ target: waiting[0]!.element, isIntersecting: true }])
        expect(pending.has('a')).toBe(false)
        await waiting[1]!.trigger('focusin')
        expect(pending.size).toBe(0)
        expect(disconnect).toHaveBeenCalled()
        wrapper.unmount()
        for (const props of [{ setups, entrance: pending }, { setups }]) {
            const w = await mountSuspended(SetupList, { props, global: { stubs } })
            expect(w.find('.setup-card-enter').exists()).toBe(false)
            if (props.entrance) expect(w.find('.setup-card-waiting').exists()).toBe(false)
            w.unmount()
        }
    })

    it('reveals images, handles detached events, decoded mounts, missing sources, and card priority', async () => {
        vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
        const wrapper = await mountSuspended(SetupImage, {
            props: { src: '/pending.png' },
            attrs: { width: 1200, height: 800 },
        })
        const skeleton = wrapper.find('.setup-skeleton')
        expect(skeleton.exists()).toBe(true)
        expect(skeleton.attributes('role')).toBe('presentation')
        expect(skeleton.attributes('aria-hidden')).toBe('true')
        expect(skeleton.attributes('aria-busy')).toBeUndefined()
        expect(skeleton.attributes('aria-live')).toBeUndefined()
        expect(skeleton.attributes('aria-label')).toBeUndefined()
        expect(skeleton.classes()).not.toContain('animate-none')
        expect(skeleton.classes()).toContain('motion-reduce:animate-none')
        expect(wrapper.find('img').attributes('decoding')).toBe('async')
        const old = wrapper.find('img').element
        Object.defineProperties(old, {
            complete: { configurable: true, value: true },
            naturalWidth: { configurable: true, value: 1200 },
        })
        vi.useFakeTimers()
        await wrapper.find('img').trigger('load')
        expect(wrapper.attributes('data-state')).toBe('revealing')
        await vi.advanceTimersByTimeAsync(140)
        expect([
            wrapper.attributes('data-state'),
            wrapper.find('.setup-skeleton').exists(),
        ]).toEqual(['ready', false])
        await wrapper.setProps({ src: '/other.png' })
        expect(wrapper.attributes('data-state')).toBe('loading')
        old.dispatchEvent(new Event('error'))
        await nextTick()
        expect(wrapper.attributes('data-state')).toBe('loading')
        await wrapper.find('img').trigger('error')
        expect([
            wrapper.attributes('data-state'),
            wrapper.find('.setup-skeleton').exists(),
            wrapper.find('img').attributes('height'),
        ]).toEqual(['error', false, '800'])
        wrapper.unmount()
        vi.useRealTimers()

        vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
        vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1200)
        const cached = await mountSuspended(SetupImage, { props: { src: '/cached.png' } })
        expect(cached.attributes('data-state')).toBe('ready')
        await cached.setProps({ src: undefined })
        expect(cached.attributes('data-state')).toBe('error')
        cached.unmount()

        const setup: ReturnType<typeof useSetupsList>['setups']['value'][number] = {
            id: 'image-test',
            name: 'Image test',
            createdAt: '2026-09-08T00:00:00Z',
            public: true,
            user: { username: 'tester', name: 'Tester', image: null, badges: [] },
            avatar: null,
            images: [
                {
                    id: 'image-test',
                    position: 0,
                    url: '/image-test.png',
                    objectKey: 'image-test.png',
                    width: 1200,
                    height: 800,
                    themeColors: ['#123456'],
                },
            ],
        }
        const card = await mountSuspended(SetupLink, {
            props: { setup, index: 0 },
            global: {
                stubs: { PopoverUser: true, NuxtTime: true, UAvatar: true, UTooltip: tooltipStub },
            },
        })
        const img = card.find('img')
        expect(img.attributes()).toMatchObject({
            width: '1200',
            height: '800',
            loading: 'eager',
            decoding: 'async',
            fetchpriority: 'high',
            sizes: '(max-width: 639px) 50vw, (max-width: 767px) 50vw, (max-width: 1023px) 33vw, 348px',
        })
        expect(img.attributes('src')).toContain('image-test.png')
        expect(img.attributes('srcset')).toContain('image-test.png')
        expect(img.attributes('srcset')).not.toMatch(/\b[12]w\b/)
        expect(img.attributes('src')).not.toMatch(/^data:/)
        await card.setProps({ index: 5 })
        expect([img.attributes('loading'), img.attributes('fetchpriority')]).toEqual([
            'eager',
            undefined,
        ])
        await card.setProps({ index: 6 })
        expect([img.attributes('loading'), img.attributes('fetchpriority')]).toEqual([
            'lazy',
            undefined,
        ])
        await card.setProps({
            setup: {
                ...setup,
                images: [{ ...setup.images[0]!, width: 1000, height: 2000 }],
            },
        })
        expect(img.attributes('height')).toBe('1250')
        card.unmount()

        const avatarCard = await mountSuspended(SetupLink, {
            props: {
                setup: {
                    ...setup,
                    user: { ...setup.user, image: '/avatar.png' },
                },
                index: 0,
            },
            global: {
                stubs: {
                    PopoverUser: slotStub('span'),
                    NuxtTime: true,
                    UTooltip: tooltipStub,
                },
            },
        })
        const avatarImg = avatarCard.findAll('img').at(1)
        expect(avatarImg?.attributes()).toMatchObject({
            loading: 'lazy',
            decoding: 'async',
        })
        avatarCard.unmount()
    })

    it('shows skeleton for eager images without revealing delay and renders truncated username instead of relative time', async () => {
        vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
        const eager = await mountSuspended(SetupImage, {
            props: { src: '/hero.png' },
            attrs: { loading: 'eager', width: 1200, height: 800, alt: 'Hero thumbnail' },
        })
        expect([
            eager.attributes('data-state'),
            eager.attributes('data-eager'),
            eager.find('.setup-skeleton').exists(),
            eager.find('img').classes().includes('text-transparent'),
        ]).toEqual(['loading', 'true', true, true])
        const heroImg = eager.find('img').element
        Object.defineProperties(heroImg, {
            complete: { configurable: true, value: true },
            naturalWidth: { configurable: true, value: 1200 },
        })
        await eager.find('img').trigger('load')
        expect([eager.attributes('data-state'), eager.find('.setup-skeleton').exists()]).toEqual([
            'ready',
            false,
        ])
        await eager.setProps({ src: '/broken-hero.png' })
        expect(eager.attributes('data-state')).toBe('loading')
        await eager.find('img').trigger('error')
        expect([eager.attributes('data-state'), eager.find('.setup-skeleton').exists()]).toEqual([
            'error',
            false,
        ])
        eager.unmount()

        const baseSetup: ReturnType<typeof useSetupsList>['setups']['value'][number] = {
            id: 'card-footer-test',
            name: 'Footer test',
            createdAt: '2026-09-08T00:00:00Z',
            public: false,
            user: { username: 'tester', name: 'Tester With Long Name', image: null, badges: [] },
            avatar: null,
            images: [
                {
                    id: 'img-1',
                    position: 0,
                    url: '/card.png',
                    objectKey: 'card.png',
                    width: 1200,
                    height: 800,
                    themeColors: ['#123456'],
                },
            ],
        }
        const card = await mountSuspended(SetupLink, {
            props: { setup: baseSetup, index: 0 },
            global: {
                stubs: {
                    PopoverUser: slotStub('span'),
                    NuxtTime: true,
                    UAvatar: true,
                    UTooltip: tooltipStub,
                },
            },
        })
        const nameEl = card.find('span.truncate')
        expect([
            nameEl.exists(),
            nameEl.text(),
            card.find('nuxt-time-stub').exists(),
            card.find('time').exists(),
            card.findAll('.min-w-0').length >= 3,
            card.find('.shrink-0[class*="lock-fill"]').exists(),
        ]).toEqual([true, 'Tester With Long Name', false, false, true, true])
        await card.setProps({ setup: { ...baseSetup, public: true, images: [] } })
        const compactNameEl = card.find('span.truncate')
        expect([
            compactNameEl.exists(),
            compactNameEl.text(),
            card.find('.shrink-0[class*="lock-fill"]').exists(),
        ]).toEqual([true, 'Tester With Long Name', false])
        card.unmount()
    })

    it('appends each page once, retries failed pages, and discards stale responses', async () => {
        const [requests, appended] = [[] as number[], [] as string[][]]
        const [staleStarted, releaseStale] = [
            Promise.withResolvers<void>(),
            Promise.withResolvers<void>(),
        ]
        let failNext = false
        registerEndpoint('/api/setups', {
            method: 'GET',
            handler: async (event) => {
                const url = new URL(event.node?.req.url ?? '/', 'http://localhost')
                const [page, limit, q] = [
                    Number(url.searchParams.get('page')),
                    Number(url.searchParams.get('limit')) || 12,
                    url.searchParams.get('q') ?? '',
                ]
                requests.push(page)
                if (failNext) throw new Error('Temporary failure')
                if (q === 'stale' && page === 2) {
                    staleStarted.resolve()
                    await releaseStale.promise
                }
                return {
                    data: [{ id: `${q === 'pagination-check' ? '' : `${q}-`}page-${page}` }],
                    pagination: paginationMeta(page, limit, limit * 3),
                }
            },
        })
        const listQuery = ref({ q: 'pagination-check' })
        let list: ReturnType<typeof useSetupsList>
        const wrapper = await mountSuspended(
            defineComponent({
                setup: () => (
                    (list = useSetupsList('latest', {
                        query: listQuery,
                        immediate: false,
                        watch: false,
                        onAppend: (ids) => appended.push(ids),
                    })),
                    () => h('div')
                ),
            }),
        )
        await list!.refresh()
        expect(list!.pagination.value?.limit).toBe(12)
        await Promise.all([list!.loadMore(), list!.loadMore()])
        expect([list!.setups.value.map((s) => s.id), requests, appended]).toEqual([
            ['page-1', 'page-2'],
            [1, 2],
            [['page-2']],
        ])
        failNext = true
        await list!.loadMore()
        expect([list!.pagination.value?.page, appended]).toEqual([2, [['page-2']]])
        failNext = false
        await list!.loadMore()
        expect(list!.setups.value.map((s) => s.id)).toEqual(['page-1', 'page-2', 'page-3'])
        expect(new Set(requests)).toEqual(new Set([1, 2, 3]))
        const count = requests.length
        await list!.loadMore()
        expect(requests).toHaveLength(count)
        await list!.refresh()
        expect(appended).toEqual([['page-2'], ['page-3']])
        listQuery.value = { q: 'stale' }
        await list!.refresh()
        const stalePage = list!.loadMore()
        await staleStarted.promise
        listQuery.value = { q: 'fresh' }
        await list!.refresh()
        expect(list!.status.value).toBe('success')
        releaseStale.resolve()
        await stalePage
        expect(list!.setups.value.map((s) => s.id)).toEqual(['fresh-page-1'])
        wrapper.unmount()
    })
})
