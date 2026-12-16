import type { SetupComposeForm } from '@avatio/core/setups'
import type { Ref } from 'vue'

export type SetupComposeEntry = SetupComposeForm['items'][number] & {
    id: string
    primarySource: CatalogItemView['primarySource']
    name: string
    image: string | null
}

const entryKey = (item: SetupComposeForm['items'][number]) => item.id ?? item.itemId

export const useSetupComposeEntries = (
    items: Readonly<Ref<SetupComposeForm['items']>>,
    setItems: (items: SetupComposeForm['items']) => void,
    entities: Ref<Record<string, CatalogItemView>>,
) => {
    const toast = useToast()
    const { t } = useI18n()
    const entries = computed<SetupComposeEntry[]>(() =>
        items.value.map((item) => ({
            ...(entities.value[item.itemId] ?? {
                id: item.itemId,
                primarySource: null,
                name: item.itemId,
                image: null,
            }),
            ...item,
            id: entryKey(item),
        })),
    )
    const totalItemsCount = computed(() => items.value.length)

    const addItem = (item: CatalogItemView) => {
        if (!item?.id || !item?.category) {
            console.error('Invalid item data:', item)
            return false
        }
        if (items.value.some(({ itemId }) => itemId === item.id)) {
            toast.add({
                id: 'item-duplicate',
                icon: 'mingcute:warning-line',
                title: t('setup.compose.itemAlreadyAdded'),
                color: 'warning',
            })
            return false
        }
        if (items.value.length >= MAX_ITEMS_PER_SETUP) {
            toast.add({
                id: 'item-limit',
                title: t('commandPalette.itemSearch.itemLimit'),
                color: 'warning',
            })
            return false
        }
        const parsed = itemCategorySchema.safeParse(item.category)
        entities.value = { ...entities.value, [item.id]: item }
        setItems([
            ...items.value,
            {
                id: crypto.randomUUID(),
                itemId: item.id,
                category: parsed.success ? parsed.data : 'other',
                note: '',
                unsupported: false,
                shapekeys: [],
            },
        ])
        return true
    }

    const updateItem = (entryId: string, update: Partial<SetupComposeForm['items'][number]>) => {
        const nextUpdate =
            typeof update.note === 'string'
                ? { ...update, note: update.note.slice(0, 300) }
                : update
        setItems(
            items.value.map((item) =>
                entryKey(item) === entryId ? { ...item, ...nextUpdate } : item,
            ),
        )
    }
    const removeItem = (category: ItemCategory, entryId: string) =>
        setItems(
            items.value.filter((item) => entryKey(item) !== entryId || item.category !== category),
        )
    const changeItemCategory = (entryId: string, category: ItemCategory) => {
        if (itemCategorySchema.safeParse(category).success) updateItem(entryId, { category })
    }
    const findEntry = (category: ItemCategory, id: string) =>
        items.value.find((item) => entryKey(item) === id && item.category === category)
    const addShapekey = (input: {
        category: ItemCategory
        id: string
        name: string
        value: number
    }) => {
        const item = findEntry(input.category, input.id)
        if (!item || item.shapekeys.length >= 64) return
        const name = input.name.trim().slice(0, 64)
        if (!name || !Number.isFinite(input.value)) return
        updateItem(input.id, {
            shapekeys: [...item.shapekeys, { name, value: input.value }],
        })
    }
    const removeShapekey = (input: { category: ItemCategory; id: string; index: number }) => {
        const item = findEntry(input.category, input.id)
        if (item)
            updateItem(input.id, { shapekeys: item.shapekeys.filter((_, i) => i !== input.index) })
    }
    const reorderCategory = (category: ItemCategory, reordered: SetupComposeEntry[]) => {
        const byId = new Map(items.value.map((item) => [entryKey(item), item]))
        setItems(
            itemCategorySchema.options.flatMap((key) =>
                key === category
                    ? reordered.flatMap(({ id }) => {
                          const item = byId.get(id)
                          return item ? [item] : []
                      })
                    : items.value.filter((item) => item.category === key),
            ),
        )
    }

    return {
        entries,
        totalItemsCount,
        addItem,
        updateItem,
        removeItem,
        changeItemCategory,
        addShapekey,
        removeShapekey,
        reorderCategory,
    }
}
