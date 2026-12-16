import { createDefaultSetupComposeForm, type SetupComposeForm } from '@avatio/core/setups'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { computed, nextTick, readonly, ref, shallowRef } from 'vue'

import type { DeviceSession } from '../../../app/composables/deviceSessions'
import { useSetupCompose } from '../../../app/composables/setupCompose'

const target = { session: { token: 'target-token' }, user: { id: 'target-user' } } as DeviceSession
const imageUrl = 'https://files.example.com/setup/source-user/image.png'
const imageMetadata = {
    [imageUrl]: {
        id: 'image-id',
        objectKey: 'setup/source-user/image.png',
        width: 640,
        height: 480,
    },
}
const itemEntry = (id: string, itemId: string, category: 'avatar' | 'accessory' = 'avatar') => ({
    id,
    itemId,
    category,
    note: '',
    unsupported: false,
    shapekeys: [],
})

describe('setup compose account switching', () => {
    const state = ref({ id: '00000000-0000-4000-8000-000000000001', revision: 1, status: 'saved' })
    const values = ref(createDefaultSetupComposeForm())
    const schedule = vi.fn()
    const flush = vi.fn()
    const load = vi.fn()
    const switchSession = vi.fn()
    const deleteRecovery = vi.fn()
    const switchAccount = vi.fn()
    const request = vi.fn()
    const regularFetch = vi.fn()
    const reload = vi.fn()
    const toast = vi.fn()
    const mocks = [
        schedule,
        flush,
        load,
        switchSession,
        deleteRecovery,
        switchAccount,
        request,
        regularFetch,
        reload,
        toast,
    ]
    let emitFormChange: (next: SetupComposeForm) => void = () => undefined
    let itemEntities: { value: Record<string, { name: string }> } | undefined

    beforeEach(() => {
        state.value = { id: '00000000-0000-4000-8000-000000000001', revision: 1, status: 'saved' }
        values.value = createDefaultSetupComposeForm()
        for (const fn of mocks) fn.mockReset()
        deleteRecovery.mockResolvedValue(undefined)
        switchAccount.mockResolvedValue(undefined)
        request.mockResolvedValue({ id: state.value.id, revision: 2 })
        itemEntities = undefined

        const noOp = vi.fn()
        for (const [k, v] of Object.entries({
            ref,
            shallowRef,
            computed,
            readonly,
            nextTick,
            inject: () => null,
            provide: noOp,
            useRoute: () => ({ query: {} }),
            useRouter: () => ({ replace: noOp }),
            useToast: () => ({ add: toast }),
            useI18n: () => ({ t: (k: string) => k }),
            useUserSession: () => ({ user: ref({ id: 'source-user' }) }),
            useDeviceSessions: () => ({ switchAccount }),
            useRequestFetch: () => request,
            useSetupDraftController: () => ({
                state: state.value,
                schedule,
                flush,
                switchSession,
                discard: noOp,
                load,
                deleteRecovery,
                requireOwner: () => 'source-user',
            }),
            useSetupComposeForm: (onChange: (next: SetupComposeForm) => void) => (
                (emitFormChange = onChange),
                {
                    values,
                    form: {
                        setFieldValue: noOp,
                        reset: (n: SetupComposeForm) => (values.value = n),
                    },
                }
            ),
            useSetupComposeEntries: (...args: unknown[]) => (
                (itemEntities = args[2] as typeof itemEntities),
                {
                    entries: ref([]),
                    totalItemsCount: computed(() => 0),
                    addItem: noOp,
                    updateItem: noOp,
                    removeItem: noOp,
                    changeItemCategory: noOp,
                    addShapekey: noOp,
                    removeShapekey: noOp,
                    reorderCategory: noOp,
                }
            ),
            useSetupComposeImages: () => ({
                getImageId: noOp,
                getSelectedImageMetadata: () => imageMetadata,
                uploads: ref([]),
                imageUploading: ref(false),
                processImages: noOp,
                cancelUpload: noOp,
                cancelAllUploads: noOp,
                retryUpload: noOp,
                removeImage: noOp,
                reorderImages: noOp,
            }),
            useCatalogItemSearch: () => ({ reset: noOp }),
            useFetch: () => ({ data: ref([]), status: ref('success'), refresh: noOp }),
            reloadNuxtApp: reload,
            $fetch: regularFetch,
            setupsInsertSchema: { safeParse: () => ({ success: true }) },
        }))
            vi.stubGlobal(k, v)
    })
    afterEach(() => vi.unstubAllGlobals())

    it('skips empty draft transfer and hydrates draft item titles with the request-scoped fetcher', async () => {
        await useSetupCompose().switchPostingAccount(target)
        expect(switchAccount).toHaveBeenCalledOnce()
        for (const fn of [schedule, flush, request, reload]) expect(fn).not.toHaveBeenCalled()

        load.mockResolvedValue({
            id: state.value.id,
            revision: 1,
            setupId: null,
            content: {
                ...createDefaultSetupComposeForm(),
                name: 'Draft',
                items: [itemEntry('entry-1', 'item-1')],
            },
        })
        request.mockResolvedValueOnce({
            id: 'item-1',
            category: 'avatar',
            primarySource: null,
            name: 'Resolved title',
            image: null,
        })
        await useSetupCompose().initialize({ draftId: state.value.id })
        expect(request).toHaveBeenCalledWith('/api/items/resolve', {
            method: 'POST',
            body: { reference: 'item-1' },
        })
        expect(regularFetch).not.toHaveBeenCalled()
        expect(itemEntities?.value['item-1']?.name).toBe('Resolved title')
    })

    it('flushes once, blocks concurrent switch, transfers/reloads on success, and retains state on flush error', async () => {
        values.value.name = 'Draft'
        values.value.images = [imageUrl]
        values.value.items = [
            itemEntry('entry-1', 'item-1', 'avatar'),
            itemEntry('entry-2', 'item-2', 'accessory'),
        ]
        state.value.status = 'unsaved'
        const pending = Promise.withResolvers<void>()
        flush.mockImplementationOnce(async () => {
            await pending.promise
            state.value.status = 'saved'
        })
        const compose = useSetupCompose()
        const calls = [compose.switchPostingAccount(target), compose.switchPostingAccount(target)]
        emitFormChange({ ...createDefaultSetupComposeForm(), name: 'Late stale snapshot' })
        pending.resolve()
        await Promise.all(calls)
        expect(schedule).toHaveBeenCalledOnce()
        expect(schedule).toHaveBeenCalledWith({ ...values.value, imageMetadata }, null)
        expect(flush).toHaveBeenCalledOnce()
        expect(request).toHaveBeenCalledWith(`/api/setup-drafts/${state.value.id}/transfer`, {
            method: 'POST',
            body: { targetSessionToken: 'target-token', expectedRevision: 1 },
        })
        expect(deleteRecovery).toHaveBeenCalledWith(state.value.id)
        expect(reload).toHaveBeenCalledOnce()

        request.mockClear()
        reload.mockClear()
        values.value = { ...createDefaultSetupComposeForm(), name: 'Unsaved draft' }
        state.value.status = 'unsaved'
        flush.mockImplementationOnce(async () => (state.value.status = 'error'))
        const failing = useSetupCompose()
        await failing.switchPostingAccount(target)
        expect([values.value.name, failing.switchingAccount.value]).toEqual([
            'Unsaved draft',
            false,
        ])
        expect(request).not.toHaveBeenCalled()
        expect(reload).not.toHaveBeenCalled()
        expect(toast).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'setup.compose.switchAccountFailed' }),
        )
    })
})
