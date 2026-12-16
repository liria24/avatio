<script setup lang="ts">
defineOptions({ inheritAttrs: false })
const { src } = defineProps<{ src?: string }>()
const attrs = useAttrs()
const eager = computed(() => attrs.loading === 'eager')
const image = useTemplateRef('image')
const initialState = () => (!src ? 'error' : 'loading')
const state = ref<'loading' | 'revealing' | 'ready' | 'error'>(initialState())
const motion = useSharedReducedMotion()
let mounted = false

const { start, stop } = useTimeoutFn(() => (state.value = 'ready'), 180, { immediate: false })
const finish = () => {
    stop()
    state.value = 'ready'
}
const loaded = (e: Event) => {
    const el = image.value?.imgEl
    if (
        !mounted ||
        !el ||
        (e.target && e.target !== el) ||
        !el.complete ||
        !el.naturalWidth ||
        state.value !== 'loading'
    )
        return
    if (eager.value || motion.value === 'reduce') return finish()
    state.value = 'revealing'
    start()
}
const failed = (e: Event | string) => {
    if (typeof e !== 'string' && e.target && e.target !== image.value?.imgEl) return
    stop()
    state.value = 'error'
}
const events = computed(() => {
    const source = src
    return {
        load: (e: Event) => source === src && loaded(e),
        error: (e: Event | string) => source === src && failed(e),
    }
})
const inspect = () => {
    const el = image.value?.imgEl
    if (!src || (el?.complete && !el.naturalWidth)) state.value = 'error'
    else if (el?.complete && el.naturalWidth > 0) finish()
}
onMounted(() => {
    mounted = true
    inspect()
})
watch(
    () => src,
    async () => {
        stop()
        state.value = initialState()
        await nextTick()
        inspect()
    },
)
watch(motion, (v) => v === 'reduce' && state.value === 'revealing' && finish())
</script>

<template>
    <span
        class="setup-image relative block overflow-hidden rounded-lg"
        :class="$attrs.class"
        :data-state="state"
        :data-eager="eager || undefined"
    >
        <USkeleton
            v-if="state === 'loading' || state === 'revealing'"
            as="span"
            aria-hidden="true"
            class="setup-skeleton pointer-events-none absolute inset-0 animate-none overflow-hidden rounded-[inherit]"
        />
        <NuxtImg
            :key="src"
            ref="image"
            v-bind="$attrs"
            :src
            :width="attrs.width as string | number | undefined"
            :height="attrs.height as string | number | undefined"
            :sizes="attrs.sizes as string | undefined"
            :alt="typeof attrs.alt === 'string' ? attrs.alt : ''"
            class="setup-image-content relative text-transparent select-none"
            @load="events.load"
            @error="events.error"
        />
        <span
            v-if="state === 'error'"
            aria-hidden="true"
            class="bg-muted text-muted pointer-events-none absolute inset-0 flex items-center justify-center rounded-[inherit]"
        >
            <Icon name="mingcute:pic-line" size="24" />
        </span>
    </span>
</template>

<style scoped>
.setup-image {
    isolation: isolate;
}
.setup-skeleton {
    background-color: color-mix(
        in oklch,
        var(--dominant-color, var(--ui-bg-elevated)),
        var(--ui-bg-elevated) 82%
    );
    box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--ui-border-muted) 55%, transparent);
}
.setup-skeleton::after {
    content: '';
    position: absolute;
    inset: 0;
    transform: translateX(-100%);
    background-image: linear-gradient(
        105deg,
        transparent 25%,
        color-mix(in oklch, var(--ui-bg-accented) 75%, transparent) 50%,
        transparent 75%
    );
    animation: setup-skeleton-shimmer 1.6s ease-in-out infinite;
}
.setup-image-content {
    color: transparent;
    opacity: 1;
}
[data-state='loading']:not([data-eager]) > .setup-image-content,
[data-state='error'] > .setup-image-content {
    opacity: 0;
}
[data-state='revealing'] > .setup-image-content {
    animation: setup-image-reveal 180ms ease-out;
}
[data-state='revealing'] > .setup-skeleton {
    animation: setup-skeleton-hide 180ms ease-out forwards;
}
@keyframes setup-skeleton-shimmer {
    to {
        transform: translateX(100%);
    }
}
@keyframes setup-image-reveal {
    from {
        opacity: 0;
        filter: blur(4px);
    }
    to {
        opacity: 1;
        filter: blur(0);
    }
}
@keyframes setup-skeleton-hide {
    to {
        opacity: 0;
    }
}
@media (prefers-reduced-motion: reduce) {
    .setup-skeleton::after {
        animation: none;
        opacity: 0;
    }
    [data-state='revealing'] > .setup-image-content,
    [data-state='revealing'] > .setup-skeleton {
        animation: none;
    }
}
</style>
