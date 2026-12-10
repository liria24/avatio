<script lang="ts" setup>
import { MasonryWall } from '@yeger/vue-masonry-wall'
import type { ObjectDirective } from 'vue'

import type { SetupEntranceBatch } from '~/composables/setupEntrance'

const {
    setups = [],
    loading = false,
    entrance,
} = defineProps<{
    setups?: ReturnType<typeof useSetupsList>['setups']['value']
    loading?: boolean
    entrance?: Map<string, SetupEntranceBatch>
}>()

const { isMobile } = useDevice()
let observer: IntersectionObserver | undefined
const waiting = new Map<HTMLElement, () => void>()
const running = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
const motion = useSharedReducedMotion()

const release = (el: HTMLElement) => {
    observer?.unobserve(el)
    waiting.delete(el)
    el.classList.remove('setup-card-waiting')
    el.removeEventListener('focusin', focus)
    if (!waiting.size) {
        observer?.disconnect()
        observer = undefined
    }
}
const finish = (el: HTMLElement) => {
    release(el)
    clearTimeout(running.get(el))
    running.delete(el)
    el.classList.remove('setup-card-enter')
}
function focus(e: Event) {
    const el = e.currentTarget as HTMLElement
    waiting.get(el)?.()
    finish(el)
}
const bindEntrance = (el: HTMLElement, value: string) => {
    const batch = entrance?.get(value)
    if (!batch || waiting.has(el)) return
    const start = () => {
        entrance?.delete(value)
        release(el)
        if (motion.value === 'reduce') return
        el.style.animationDelay = `${batch.delay}ms`
        el.classList.add('setup-card-enter')
        el.addEventListener('focusin', focus)
        running.set(
            el,
            setTimeout(() => finish(el), batch.delay + 180),
        )
    }
    if (!batch.appended || motion.value === 'reduce' || typeof IntersectionObserver === 'undefined')
        return start()
    observer ??= new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) waiting.get(e.target as HTMLElement)?.()
    })
    waiting.set(el, start)
    el.classList.add('setup-card-waiting')
    el.addEventListener('focusin', focus)
    observer.observe(el)
}

const vEntrance: ObjectDirective<HTMLElement, string> = {
    getSSRProps: ({ value }) => {
        const batch = entrance?.get(value)
        return batch
            ? { class: 'setup-card-enter', style: { animationDelay: `${batch.delay}ms` } }
            : {}
    },
    mounted: (el, { value }) => bindEntrance(el, value),
    updated: (el, { value }) => bindEntrance(el, value),
    beforeUnmount: finish,
}

watch(motion, (v) => {
    if (v !== 'reduce') return
    for (const start of [...waiting.values()]) start()
    for (const el of running.keys()) finish(el)
})
onBeforeUnmount(() => {
    for (const el of [...waiting.keys(), ...running.keys()]) finish(el)
})
</script>

<template>
    <div class="flex w-full flex-col gap-3 self-center">
        <Icon
            v-if="loading && !setups?.length"
            name="svg-spinners:ring-resize"
            size="24"
            class="mt-4 self-center bg-zinc-500"
        />
        <p v-else-if="!setups?.length" class="text-muted mt-4 self-center text-center text-sm">
            {{ $t('search.listEmpty') }}
        </p>
        <MasonryWall
            v-else
            :items="setups"
            :key-mapper="(item) => item.id"
            :column-width="240"
            :gap="6"
            :min-columns="2"
            :max-columns="3"
            :ssr-columns="isMobile ? 2 : 3"
        >
            <template #default="{ item, index }">
                <div :key="item.id" v-entrance="item.id"><SetupsLink :setup="item" :index /></div>
            </template>
        </MasonryWall>
    </div>
</template>

<style scoped>
.setup-card-enter {
    animation: setup-card-enter 180ms ease-out backwards;
}
.setup-card-waiting {
    opacity: 0;
}
.setup-card-enter:focus-within,
.setup-card-waiting:focus-within {
    animation: none;
    opacity: 1;
}
@keyframes setup-card-enter {
    from {
        opacity: 0;
    }
    to {
        opacity: 1;
    }
}
@media (prefers-reduced-motion: reduce) {
    .setup-card-enter,
    .setup-card-waiting {
        animation: none;
        opacity: 1;
    }
}
</style>
