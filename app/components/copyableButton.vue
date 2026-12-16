<script setup lang="ts">
import type { ButtonProps } from '@nuxt/ui'

interface Props extends ButtonProps {
    value?: string
    copyable?: boolean
}
const props = withDefaults(defineProps<Props>(), { copyable: true })
defineOptions({ inheritAttrs: false })

const attrs = useAttrs()
const { copy, copied } = useClipboard()
const isHovered = ref(false)

const resolvedAttrs = computed((): ButtonProps => {
    const { value: _v, copyable: _c, ...buttonProps } = props
    if (!props.copyable) return { ...attrs, ...buttonProps }
    const showCheck = copied.value
    const showCopy = isHovered.value && !copied.value
    if (props.icon || props.leadingIcon) {
        const { icon: _i, leadingIcon: _l, ...rest } = buttonProps
        if (showCheck) return { ...attrs, ...rest, icon: 'mingcute:check-line' }
        if (showCopy) return { ...attrs, ...rest, icon: 'mingcute:copy-2-fill' }
        return { ...attrs, ...buttonProps }
    }
    const existingUi = props.ui ?? {}
    return {
        ...attrs,
        ...buttonProps,
        icon: showCheck ? 'mingcute:check-line' : 'mingcute:copy-2-fill',
        ui: {
            ...existingUi,
            leadingIcon: (defaults: string) => [
                typeof existingUi.leadingIcon === 'function'
                    ? existingUi.leadingIcon(defaults)
                    : [defaults, existingUi.leadingIcon],
                !(showCheck || showCopy) && 'opacity-0',
                'transition-opacity',
            ],
        },
    }
})
const handleClick = () => props.copyable && copy(props.value ?? props.label ?? '')
</script>

<template>
    <UButton
        v-bind="resolvedAttrs"
        @click="handleClick"
        @mouseenter="isHovered = true"
        @mouseleave="isHovered = false"
    >
        <template v-for="name in Object.keys($slots)" :key="name" #[name]><slot :name /></template>
    </UButton>
</template>
