import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { computed, effectScope, ref } from 'vue'

import { useSetupComposeImages } from '../../../app/composables/setupComposeImages'

const uploaded = (name: string) => ({
    url: `https://files.example.com/setup/user/${name}`,
    objectKey: `setup/user/${name}`,
    contentType: 'image/png',
    size: 10,
    etag: name,
    width: 100,
    height: 100,
    themeColors: [],
})

describe('setup compose image uploads', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('keeps selection order when an earlier failed upload is retried later', async () => {
        const images = ref<string[]>([])
        const metadata = ref<Record<string, SetupImageMetadata>>({})
        const uploadImage = vi
            .fn()
            .mockRejectedValueOnce(new Error('temporary'))
            .mockResolvedValueOnce(uploaded('second.png'))
            .mockResolvedValueOnce(uploaded('first.png'))
        for (const [k, v] of Object.entries({
            uploadImage,
            useToast: () => ({ add: vi.fn() }),
            useI18n: () => ({ t: (k: string) => k }),
            ref,
            computed,
        }))
            vi.stubGlobal(k, v)
        const scope = effectScope()
        const compose = scope.run(() =>
            useSetupComposeImages(images, (next) => (images.value = next), metadata),
        )!
        compose.processImages([
            new File(['first'], 'first.png', { type: 'image/png' }),
            new File(['second'], 'second.png', { type: 'image/png' }),
        ])
        await vi.waitFor(() => expect(images.value).toEqual([uploaded('second.png').url]))
        const failed = compose.uploads.value.find(({ status }) => status === 'failed')
        expect(failed?.file.name).toBe('first.png')
        compose.retryUpload(failed!.id)
        await vi.waitFor(() =>
            expect(images.value).toEqual([uploaded('first.png').url, uploaded('second.png').url]),
        )
        scope.stop()
    })
})
