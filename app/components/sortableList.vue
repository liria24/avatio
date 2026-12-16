<script lang="ts">
import { createChange, createReorder, definePrimitive } from '@ui-sdk/core'
import type { ReorderDraft, ReorderOrientation } from '@ui-sdk/core'

interface SortableOptions {
    value: string[]
    orientation: ReorderOrientation
    disabled: boolean
    onValueChange: (order: string[]) => void
}

const sortablePrimitive = definePrimitive({
    name: 'sortable-list',
    options: {
        value: 'list',
        orientation: 'string',
        disabled: 'boolean',
        onValueChange: 'callback',
    },
    state: (options: SortableOptions) => ({
        value: options.value,
        moving: null as ReorderDraft | null,
    }),
    sync: (options) => ({ value: options.value }),
    controlled: ['value'],
    api(context) {
        const change = createChange(context)
        return {
            reorder: createReorder(context, {
                slot: 'item',
                key: 'value',
                draft: 'moving',
                orientation: () => context.options().orientation,
                disabled: () => context.options().disabled,
                set: (value, details) => change('value', value, details),
                preview: true,
            }),
        }
    },
    slots: (slot) => ({
        item: slot<{ value: string }>({
            props: { value: 'string' },
            bind: (element, part) => part.api.reorder.bind(element, part),
        }),
    }),
})
</script>

<script setup lang="ts" generic="T">
export interface SortableDragProps {
    onPointerdown: (event: PointerEvent) => void
    onKeydown: (event: KeyboardEvent) => void
}

const props = withDefaults(
    defineProps<{
        itemKey?: (item: T, index: number) => string
        orientation?: ReorderOrientation
        disabled?: boolean
        itemClass?: string
    }>(),
    { orientation: 'vertical', disabled: false, itemClass: undefined },
)
const values = defineModel<T[]>({ required: true })

const entries = computed(() =>
    values.value.map((item, index) => ({
        key: props.itemKey ? props.itemKey(item, index) : String(item),
        item,
    })),
)
const byKey = computed(() => new Map(entries.value.map((e) => [e.key, e.item])))
const keys = computed(() => entries.value.map((e) => e.key))

const handle = usePrimitive(sortablePrimitive, () => ({
    value: keys.value,
    orientation: props.orientation,
    disabled: props.disabled,
    onValueChange: (nextOrder) => {
        values.value = nextOrder.flatMap((key) => {
            const found = byKey.value.get(key)
            return found !== undefined ? [found] : []
        })
    },
}))

const ordered = computed(() =>
    handle.api.reorder.order(handle.state).flatMap((key) => {
        const item = byKey.value.get(key)
        return item !== undefined ? [{ key, item }] : []
    }),
)

const dragProps = (key: string): SortableDragProps => ({
    onPointerdown: (event: PointerEvent) => handle.api.reorder.pointerdown(event, key),
    onKeydown: (event: KeyboardEvent) => handle.api.reorder.keydown(event, key),
})
</script>

<template>
    <div>
        <div
            v-for="({ key, item }, index) in ordered"
            :key="key"
            v-bind="handle.slot('item', { value: key })"
            :class="itemClass"
            :data-moving="handle.api.reorder.moving(handle.state, key) || undefined"
        >
            <slot
                :item
                :index
                :drag-props="dragProps(key)"
                :moving="handle.api.reorder.moving(handle.state, key)"
            />
        </div>
    </div>
</template>
