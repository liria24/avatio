<script setup lang="ts">
type Position = Pick<SetupPoint, 'x' | 'y'>
const DIRECTIONS: Record<string, readonly [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
}

const props = defineProps<{
    point: SetupPoint
    name: string
    image?: string | null
    surface?: HTMLImageElement | null
    selected: boolean
    disabled: boolean
    describedby: string
}>()
const emit = defineEmits<{
    select: []
    moveStart: []
    move: [position: Position]
    moveEnd: [position: Position]
    moveCancel: []
}>()

const marker = useTemplateRef<HTMLButtonElement>('marker')
let start: { clientX: number; clientY: number; x: number; y: number } | undefined
let position: Position | undefined
let keyboardPosition: Position | undefined
let dragged = false
let suppressClick = false

const offsetPoint = (base: Position, dx: number, dy: number) => {
    const b = props.surface!.getBoundingClientRect()
    return normalizeSetupPoint(b.left + base.x * b.width + dx, b.top + base.y * b.height + dy, b)
}
const finishKeyboard = () => {
    if (!keyboardPosition) return
    const next = keyboardPosition
    keyboardPosition = undefined
    emit('moveEnd', next)
}

useDraggable(marker, {
    preventDefault: true,
    stopPropagation: true,
    disabled: () => props.disabled,
    onStart: (_pos, event) => {
        if (!props.surface || start) return false
        finishKeyboard()
        start = {
            clientX: event.clientX,
            clientY: event.clientY,
            x: props.point.x,
            y: props.point.y,
        }
        dragged = suppressClick = false
        marker.value?.setPointerCapture?.(event.pointerId)
    },
    onMove: (_pos, event) => {
        if (!start || !props.surface) return
        const dx = event.clientX - start.clientX
        const dy = event.clientY - start.clientY
        if (!dragged) {
            if (Math.hypot(dx, dy) < 5) return
            dragged = true
            emit('moveStart')
        }
        emit('move', (position = offsetPoint(start, dx, dy)))
    },
    onEnd: (_pos, event) => {
        if (dragged) {
            suppressClick = true
            if (event.type === 'pointercancel' || !position) emit('moveCancel')
            else emit('moveEnd', position)
            marker.value?.focus()
        }
        start = position = undefined
        dragged = false
    },
})

const onClick = () => (suppressClick ? (suppressClick = false) : emit('select'))
const onKeydown = (e: KeyboardEvent) => {
    suppressClick = false
    if (e.key === 'Escape' && keyboardPosition) {
        e.preventDefault()
        e.stopPropagation()
        keyboardPosition = undefined
        return emit('moveCancel')
    }
    const dir = DIRECTIONS[e.key]
    if (!dir || !props.surface || props.disabled) return
    e.preventDefault()
    e.stopPropagation()
    if (!keyboardPosition) {
        keyboardPosition = { x: props.point.x, y: props.point.y }
        emit('moveStart')
    }
    const step = e.shiftKey ? 10 : 1
    emit('move', (keyboardPosition = offsetPoint(keyboardPosition, dir[0] * step, dir[1] * step)))
}
const cancel = () => {
    start = position = keyboardPosition = undefined
    dragged = false
    suppressClick = true
}
defineExpose({ cancel })
</script>

<template>
    <button
        ref="marker"
        type="button"
        :data-point-id="point.id"
        :style="setupPointStyle(point)"
        :aria-label="name"
        :aria-describedby="describedby"
        :aria-pressed="selected"
        :disabled
        class="absolute grid size-11 -translate-1/2 cursor-grab touch-none place-items-center overflow-hidden rounded-full bg-white shadow-lg ring-2 outline-none select-none focus-visible:ring-4 active:cursor-grabbing"
        :class="selected ? 'ring-primary' : 'ring-default'"
        @click.stop="onClick"
        @keydown="onKeydown"
        @keyup="$event.key in DIRECTIONS && finishKeyboard()"
        @blur="finishKeyboard"
    >
        <NuxtImg
            v-if="image"
            :src="image"
            alt=""
            width="44"
            height="44"
            draggable="false"
            class="pointer-events-none size-full object-cover"
        />
        <Icon
            v-else
            name="mingcute:package-2-fill"
            size="22"
            class="pointer-events-none text-neutral-800"
        />
    </button>
</template>
