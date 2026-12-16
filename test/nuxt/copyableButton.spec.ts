import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vite-plus/test'

import CopyableButton from '~/components/copyableButton.vue'

const copyMock = vi.fn()
mockNuxtImport('useClipboard', () => () => ({ copy: copyMock, copied: ref(false) }))

describe('CopyableButton', () => {
    it.each([
        [{ label: 'Copy test', value: 'copied-value' }, 'copied-value'],
        [{ label: 'No copy', copyable: false }, undefined],
    ])('handles click for %j', async (props, expected) => {
        copyMock.mockClear()
        const wrapper = await mountSuspended(CopyableButton, { props })
        expect(wrapper.text()).toContain(props.label)
        await wrapper.trigger('click')
        if (expected) expect(copyMock).toHaveBeenCalledWith(expected)
        else expect(copyMock).not.toHaveBeenCalled()
    })
})
