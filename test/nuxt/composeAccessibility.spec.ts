import { mockNuxtImport, mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { DOMWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { ref } from 'vue'

import Coauthors from '~/components/setups/compose/coauthors.vue'
import Item from '~/components/setups/compose/item.vue'
import Items from '~/components/setups/compose/items.vue'
import type { SetupComposeEntry } from '~/composables/setupComposeEntries'

const mocks = vi.hoisted(() => ({ compose: {} as Record<string, unknown> }))
mockNuxtImport('useSetupCompose', () => () => mocks.compose)
mockNuxtImport('useI18n', () => () => ({ t: (k: string) => k }))
registerEndpoint('/api/items/suggested', () => [])

const entry = (id: string, category: ItemCategory = 'avatar'): SetupComposeEntry => ({
    id,
    itemId: id,
    name: id,
    category,
    note: '',
    shapekeys: [],
    unsupported: false,
    image: null,
    primarySource: null,
})
const menuAction = async (label: string) => {
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull())
    await new DOMWrapper(
        [...document.querySelectorAll('[role="menuitem"]')].find((i) =>
            i.textContent?.includes(label),
        )!,
    ).trigger('click')
    await nextTick()
}

describe('Compose keyboard controls', () => {
    beforeEach(() => clearNuxtData())
    afterEach(() => vi.restoreAllMocks())

    it('reorders only the selected category, keeps focus on the moved item, and focuses a neighbour after removal', async () => {
        const entries = ref([entry('Alpha'), entry('Beta'), entry('Other', 'other')])
        mocks.compose = {
            entries,
            totalItemsCount: computed(() => entries.value.length),
            itemSearchTerm: ref(''),
            itemScrollTop: ref(0),
            values: ref({ images: [] }),
            reorderCategory: vi.fn((c: ItemCategory, next: SetupComposeEntry[]) => {
                entries.value = [...next, ...entries.value.filter((i) => i.category !== c)]
            }),
            removeItem: (_c: ItemCategory, id: string) => {
                entries.value = entries.value.filter((i) => i.id !== id)
            },
        }
        const wrapper = await mountSuspended(Items, {
            attachTo: document.body,
            global: {
                mocks: { $t: (k: string) => k },
                stubs: {
                    CommandPaletteItemSearch: { template: '<input aria-label="Search items" />' },
                },
            },
        })
        const trigger = wrapper.get('[data-entry-id="Alpha"] [data-reorder]')
        await trigger.trigger('keydown', { key: 'Enter' })
        await menuAction('reorder.down')
        expect(entries.value.map(({ id }) => id)).toEqual(['Beta', 'Alpha', 'Other'])
        await vi.waitFor(() => expect(document.activeElement).toBe(trigger.element))
        expect(wrapper.get('[role="status"]').text()).toBe('reorder.position')
        await wrapper.get('[data-entry-id="Alpha"] [data-remove]').trigger('click')
        await vi.waitFor(() =>
            expect(document.activeElement).toBe(
                wrapper.get('[data-entry-id="Other"] [data-remove]').element,
            ),
        )
        wrapper.unmount()
    })

    it('reorders coauthors and returns focus to the add button when the last row is removed', async () => {
        const coauthors = ref(
            ['Ada', 'Bo'].map((name) => ({
                userId: name,
                username: name,
                note: '',
                user: { name, image: null },
            })),
        )
        mocks.compose = {
            coauthors,
            setCoauthors: (next: typeof coauthors.value) => (coauthors.value = next),
            removeCoauthor: (id: string) =>
                (coauthors.value = coauthors.value.filter(({ userId }) => userId !== id)),
        }
        const wrapper = await mountSuspended(Coauthors, {
            attachTo: document.body,
            global: { mocks: { $t: (k: string) => k } },
        })
        const trigger = wrapper.get('[data-coauthor-id="Bo"] [data-reorder]')
        await trigger.trigger('keydown', { key: 'Enter' })
        await menuAction('reorder.up')
        expect(coauthors.value.map(({ userId }) => userId)).toEqual(['Bo', 'Ada'])
        await vi.waitFor(() => expect(document.activeElement).toBe(trigger.element))
        expect(wrapper.get('input').attributes('aria-label')).toBe('dynamicFields.noteFor')
        await wrapper.get('[data-coauthor-id="Bo"] [data-remove]').trigger('click')
        await wrapper.get('[data-coauthor-id="Ada"] [data-remove]').trigger('click')
        await vi.waitFor(() =>
            expect(document.activeElement).toBe(wrapper.get('[data-add-coauthor]').element),
        )
        wrapper.unmount()
    })

    it('labels shapekey fields, focuses invalid input, and keeps focus after add/remove', async () => {
        const shapekeys = ref<SetupEntryShapekey[]>([])
        const wrapper = await mountSuspended(Item, {
            props: { item: entry('Avatar'), index: 0, count: 1, shapekeys: shapekeys.value },
            global: { mocks: { $t: (k: string) => k } },
            attrs: {
                'onShapekey-add': (k: SetupEntryShapekey) =>
                    shapekeys.value.push({ name: k.name, value: k.value }),
                'onShapekey-remove': ({ index }: { index: number }) =>
                    shapekeys.value.splice(index, 1),
            },
            attachTo: document.body,
        })
        await wrapper
            .findAll('button')
            .find((b) => b.text().includes('setup.compose.items.shapekeys'))!
            .trigger('click')
        await vi.waitFor(() =>
            expect(
                document.querySelector('input[aria-label="dynamicFields.shapekeyName"]'),
            ).not.toBeNull(),
        )
        const name = document.querySelector<HTMLInputElement>(
            'input[aria-label="dynamicFields.shapekeyName"]',
        )!
        document
            .querySelector<HTMLButtonElement>('button[aria-label="dynamicFields.addShapekey"]')!
            .click()
        await vi.waitFor(() => expect(name.getAttribute('aria-invalid')).toBe('true'))
        expect([
            document.activeElement,
            document.getElementById(name.getAttribute('aria-describedby')!)?.getAttribute('role'),
            wrapper.emitted('shapekey-add'),
        ]).toEqual([name, 'alert', undefined])
        await new DOMWrapper(name).setValue('Smile')
        await new DOMWrapper(name).trigger('keydown', { key: 'Enter' })
        expect([
            wrapper.emitted('shapekey-add')?.at(-1),
            shapekeys.value,
            document.activeElement,
        ]).toEqual([
            [{ category: 'avatar', id: 'Avatar', name: 'Smile', value: 0 }],
            [{ name: 'Smile', value: 0 }],
            name,
        ])
        document.querySelector<HTMLButtonElement>('[data-shapekey-remove]')!.click()
        expect(shapekeys.value).toEqual([])
        await vi.waitFor(() => expect(document.activeElement).toBe(name))
        wrapper.unmount()
    })
})
