<script setup lang="ts">
interface Props {
    title?: string
    description?: string
}

const { title = 'Avatio', description } = defineProps<Props>()

const clippedDescription = computed(() => {
    const characters = Array.from(description?.trim() ?? '')
    if (characters.length <= 240) return characters.join('')
    return `${characters.slice(0, 239).join('').trimEnd()}…`
})
</script>

<template>
    <div
        class="flex size-full bg-[#b7b7c0] p-6 text-[#18181b]"
        style="font-family: 'Geist', 'Noto Sans JP', sans-serif"
    >
        <div class="flex flex-1 flex-col justify-between rounded-[36px] bg-white p-[72px]">
            <div class="flex flex-col gap-6">
                <h1
                    class="line-clamp-3 max-w-[960px] text-[68px] leading-[1.12] font-extrabold tracking-normal"
                >
                    {{ title }}
                </h1>
                <p
                    v-if="clippedDescription"
                    class="line-clamp-3 max-w-[900px] text-[34px] leading-[1.45] font-medium text-[#71717b]"
                >
                    {{ clippedDescription }}
                </p>
            </div>
            <div class="flex items-center justify-end">
                <svg
                    width="80"
                    height="80"
                    viewBox="0 0 64 64"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="#18181b"
                    stroke="#18181b"
                    aria-hidden="true"
                >
                    <g transform="matrix(0.0954084,0,0,0.0954084,-22.4782,-27.0578)">
                        <path
                            d="M250.788,674.839C247.64,656.695 246,638.038 246,619C246,439.628 391.628,294 571,294C750.372,294 896,439.628 896,619C896,716.926 852.596,804.795 783.993,864.401L784.337,536.301C784.407,470.062 744.541,410.313 683.35,384.948C622.16,359.583 551.714,373.605 504.9,420.467L250.788,674.839ZM657.735,932.278C630.12,939.917 601.033,944 571,944C459.358,944 360.788,887.586 302.267,801.733L583.769,520.231C596.161,507.839 614.797,504.132 630.988,510.839C647.179,517.545 657.735,533.344 657.735,550.869L657.735,932.278Z"
                        />
                    </g>
                </svg>
            </div>
        </div>
    </div>
</template>
