import { createDefaultSetupComposeForm, isEmptySetupComposeForm } from '@avatio/core/setups'
import { describe, expect, it, vi } from 'vite-plus/test'
import { effectScope, nextTick, reactive } from 'vue'

import { useSetupComposeForm } from '../../../app/composables/setupComposeForm'

const withCompose = async (
    onChange: (v: ReturnType<typeof createDefaultSetupComposeForm>) => void,
    fn: (c: ReturnType<typeof useSetupComposeForm>) => Promise<void>,
) => {
    const scope = effectScope()
    try {
        await fn(scope.run(() => useSetupComposeForm(onChange))!)
    } finally {
        scope.stop()
    }
}

describe('setup compose form autosave subscription', () => {
    it('recognizes empty form, snapshots field changes, and clones nested items', async () => {
        expect([
            isEmptySetupComposeForm(createDefaultSetupComposeForm()),
            isEmptySetupComposeForm({ ...createDefaultSetupComposeForm(), name: 'draft' }),
        ]).toEqual([true, false])
        const onChange = vi.fn()
        await withCompose(onChange, async (compose) => {
            compose.form.setFieldValue('name', 'saved from UI')
            await nextTick()
            expect(onChange).toHaveBeenLastCalledWith(
                expect.objectContaining({ name: 'saved from UI' }),
            )
            expect(onChange.mock.lastCall?.[0]).not.toBe(compose.values.value)
            const item = reactive({
                id: 'entry',
                itemId: 'catalog-item',
                category: 'other' as const,
                note: '',
                unsupported: false,
                shapekeys: [{ name: 'Smile', value: 0.5 }],
            })
            compose.form.setFieldValue('items', [item])
            await nextTick()
            expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ items: [item] }))
            const saved = onChange.mock.lastCall?.[0]
            item.shapekeys[0]!.value = 0.8
            expect(saved.items[0].shapekeys[0].value).toBe(0.5)
        })
    })

    it('skips identical draft restores, observes synchronous restoration guards, and avoids subscriber reentry', async () => {
        const onChange = vi.fn()
        await withCompose(onChange, async (compose) => {
            compose.form.reset({ ...createDefaultSetupComposeForm(), name: 'Restored draft' })
            await nextTick()
            expect(onChange).toHaveBeenCalledOnce()
            onChange.mockClear()
            compose.form.reset({ ...createDefaultSetupComposeForm(), name: 'Restored draft' })
            await nextTick()
            expect(onChange).not.toHaveBeenCalled()
            compose.form.setFieldValue('name', 'Edited draft')
            await nextTick()
            expect(onChange).toHaveBeenCalledOnce()
            expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ name: 'Edited draft' }))
        })

        const schedule = vi.fn()
        let restoring = false
        await withCompose(
            (v) => {
                if (!restoring) schedule(v)
            },
            async (compose) => {
                restoring = true
                compose.form.reset({ ...createDefaultSetupComposeForm(), name: 'Restored draft' })
                restoring = false
                await nextTick()
                expect(schedule).not.toHaveBeenCalled()
                compose.form.setFieldValue('name', 'Edited draft')
                await nextTick()
                expect(schedule).toHaveBeenCalledOnce()
                expect(schedule).toHaveBeenCalledWith(
                    expect.objectContaining({ name: 'Edited draft' }),
                )
            },
        )

        const snapshots: { name: string; description: string }[] = []
        const scope = effectScope()
        let compose: ReturnType<typeof useSetupComposeForm>
        compose = scope.run(() =>
            useSetupComposeForm((v) => {
                snapshots.push(v)
                compose.form.setFieldValue('name', v.name)
            }),
        )!
        try {
            compose.form.setFieldValue('name', 'First input')
            compose.form.setFieldValue('description', 'Description input')
            compose.form.setFieldValue('name', 'Second input')
            await nextTick()
            expect(snapshots).toMatchObject([
                { name: 'First input', description: '' },
                { name: 'First input', description: 'Description input' },
                { name: 'Second input', description: 'Description input' },
            ])
            await nextTick()
            expect(snapshots).toHaveLength(3)
        } finally {
            scope.stop()
        }
    })
})
