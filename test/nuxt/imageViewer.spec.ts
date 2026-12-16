import { mountSuspended } from '@nuxt/test-utils/runtime'
import { afterEach, expect, it, vi } from 'vite-plus/test'

import ImageViewer from '~/components/imageViewer.vue'

afterEach(() => document.querySelectorAll('[data-viewer-test]').forEach((el) => el.remove()))

it('names the fullscreen dialog and restores focus across reopenings', async () => {
    const launcher = Object.assign(document.createElement('button'), { textContent: 'Open image' })
    launcher.dataset.viewerTest = ''
    document.body.appendChild(launcher)
    const wrapper = await mountSuspended(ImageViewer, {
        props: { src: '/test.png', alt: 'Portrait', open: false },
        attachTo: document.body,
    })
    for (const alt of ['Portrait', 'Landscape']) {
        launcher.focus()
        await wrapper.setProps({ open: true, alt })
        await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull())
        const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
        expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe(
            alt,
        )
        const close = dialog.querySelector<HTMLButtonElement>('button')!
        await vi.waitFor(() => expect(document.activeElement).toBe(close))
        expect(close.getAttribute('aria-label')).toBeTruthy()
        close.click()
        await vi.waitFor(() => expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false]))
        await wrapper.setProps({ open: false })
        await vi.waitFor(() => expect(document.activeElement).toBe(launcher))
    }
    wrapper.unmount()
})
