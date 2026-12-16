import type { Ref } from 'vue'

export const dualFilter = <T extends string = 'true' | 'false'>(
    filter: Ref<string[]>,
    pos: string,
    neg: string,
    posVal: T = 'true' as T,
    negVal: T = 'false' as T,
) =>
    computed<T | undefined>(() => {
        const hasPos = filter.value.includes(pos)
        const hasNeg = filter.value.includes(neg)
        return hasPos && !hasNeg ? posVal : hasNeg && !hasPos ? negVal : undefined
    })

export const timeColumn = (accessorKey: string, header: string, locale: Ref<string>) => {
    const NuxtTime = resolveComponent('NuxtTime')
    return {
        accessorKey,
        header,
        meta: { class: { td: 'text-xs leading-none font-mono' } },
        cell: ({ row }: { row: { getValue: (key: string) => unknown } }) =>
            h(NuxtTime, {
                datetime: row.getValue(accessorKey) as string | Date,
                dateStyle: 'short',
                timeStyle: 'short',
                locale,
            }),
    }
}

export const useEnumQuery = <T extends string>(key: string, values: readonly T[], fallback: T) => {
    const raw = useRouteQuery<T | null>(key, null, { mode: 'push' })
    return computed<T>({
        get: () => (raw.value && values.includes(raw.value) ? raw.value : fallback),
        set: (value) => (raw.value = value === fallback ? null : value),
    })
}

export const formatEmailSender = (email: { fromName?: string | null; fromAddress: string }) =>
    email.fromName ? `${email.fromName} <${email.fromAddress}>` : email.fromAddress
