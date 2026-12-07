import { describe, expect, it } from 'vite-plus/test'

import { useSetupEntrance } from '../../app/composables/setupEntrance'

describe('page-owned Setup entrance assignments', () => {
    it('commits only successful displays per tab, fixes batch delays, and never reassigns consumed IDs', () => {
        const e1 = useSetupEntrance()
        expect(e1.display('owned', false, ['a']).size).toBe(0)
        expect(e1.tabs.owned.visited).toBe(false)
        expect(e1.display('owned', true, ['a']).get('a')?.delay).toBe(0)
        expect(e1.display('latest', true, ['a']).has('a')).toBe(true)
        expect(e1.display('owned', true, ['a']).size).toBe(0)
        e1.display('bookmarked', true, [])
        expect(e1.tabs.bookmarked.visited).toBe(true)
        expect(e1.display('bookmarked', true, ['new-filter-result']).size).toBe(0)
        e1.append('owned', ['background'])
        expect(e1.display('owned', true, ['a', 'background']).size).toBe(0)

        const e2 = useSetupEntrance()
        const ids = Array.from({ length: 24 }, (_, i) => String(i))
        const pending = e2.display('latest', true, ids)
        expect([...pending.values()].map((b) => b.delay)).toEqual(
            ids.map((_, rank) => rank * (180 / 23)),
        )
        pending.delete('0')
        e2.append('latest', ['0', '24', '25'])
        expect([
            pending.has('0'),
            pending.get('23')?.delay,
            pending.get('24'),
            pending.get('25')?.delay,
        ]).toEqual([false, 180, { delay: 0, appended: true }, 32])
        e2.display('latest', true, [...ids, 'filter'])
        expect(pending.has('filter')).toBe(false)
        expect(useSetupEntrance().display('latest', true, ['0']).has('0')).toBe(true)
    })
})
