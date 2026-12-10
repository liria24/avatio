<script lang="ts" setup>
import { useForm } from '@tanstack/vue-form'

type EditableOverride = AdminCatalogItemView & { pendingCategory: ItemCategory }

const props = defineProps<{ initialOverrides: AdminCatalogItemView[] }>()
const toast = useToast()
const itemCategory = useItemCategory()
const categoryOptions = itemCategorySchema.options.map((value) => ({
    label: itemCategory[value].label,
    value,
}))
const toEditable = (items: AdminCatalogItemView[]): EditableOverride[] =>
    items.flatMap((i) =>
        i.manualCategoryOverride ? [{ ...i, pendingCategory: i.manualCategoryOverride }] : [],
    )

const overrideForm = useForm({
    defaultValues: { entries: toEditable(props.initialOverrides) },
    onSubmit: () => undefined,
})
const saving = reactive(new Set<string>())
const errors = reactive(new Map<string, string>())
const overrideList = useTemplateRef<HTMLElement>('overrideList')
const overrideSearch = useTemplateRef<HTMLElement>('overrideSearch')
const announcement = ref('')
const overrideId = useId()

const focusOverride = async (id?: string) => {
    await nextTick()
    ;(id
        ? overrideList.value?.querySelector<HTMLElement>(
              `[data-override-id="${CSS.escape(id)}"] [role="combobox"]`,
          )
        : overrideSearch.value?.querySelector<HTMLInputElement>('input')
    )?.focus()
}

const addOverride = (item: CatalogItemView) => {
    if (overrideForm.state.values.entries.some((e) => e.id === item.id)) return
    overrideForm.pushFieldValue('entries', {
        ...item,
        manualCategoryOverride: null,
        pendingCategory: item.category,
    })
    void focusOverride(item.id)
    announcement.value = `Added ${item.name}.`
}

const setCategory = (index: number, pendingCategory: ItemCategory) =>
    overrideForm.setFieldValue('entries', (entries) =>
        entries.map((e, i) => (i === index ? { ...e, pendingCategory } : e)),
    )

const mutateOverride = async (index: number, remove: boolean) => {
    const entry = overrideForm.state.values.entries[index]
    if (!entry) return
    saving.add(entry.id)
    errors.delete(entry.id)
    try {
        const item = await $fetch<AdminCatalogItemView>(`/api/admin/items/${entry.id}`, {
            method: 'PATCH',
            body: { categoryOverride: remove ? null : entry.pendingCategory },
        })
        if (remove) {
            overrideForm.setFieldValue('entries', (list) => list.filter((e) => e.id !== entry.id))
            const list = overrideForm.state.values.entries
            void focusOverride(list[Math.min(index, list.length - 1)]?.id)
            announcement.value = `Removed ${entry.name}.`
        } else {
            overrideForm.setFieldValue('entries', (list) =>
                list.map((c) =>
                    c.id === item.id
                        ? { ...item, pendingCategory: item.manualCategoryOverride ?? item.category }
                        : c,
                ),
            )
        }
        toast.add({ title: `Category override ${remove ? 'removed' : 'saved'}`, color: 'success' })
    } catch (error) {
        const verb = remove ? 'removal' : 'save'
        console.error(`Error ${remove ? 'removing' : 'saving'} category override:`, error)
        errors.set(entry.id, `Category override ${verb} failed. Please try again.`)
        toast.add({ title: `Category override ${verb} failed`, color: 'error' })
    } finally {
        saving.delete(entry.id)
        if (errors.has(entry.id)) void focusOverride(entry.id)
    }
}

defineExpose({
    reset: (items: AdminCatalogItemView[]) => {
        overrideForm.reset({ entries: toEditable(items) })
        errors.clear()
    },
})
</script>

<template>
    <UPageCard
        title="Item category overrides"
        description="Search the existing Catalog, then save or remove each override independently."
        variant="subtle"
    >
        <div ref="overrideList" class="flex flex-col gap-3">
            <p role="status" aria-live="polite" aria-atomic="true" class="sr-only">
                {{ announcement }}
            </p>
            <div ref="overrideSearch">
                <CommandPaletteItemSearch
                    endpoint="/api/admin/items"
                    :allow-resolve="false"
                    @select="addOverride"
                />
            </div>
            <overrideForm.ArrayField v-slot="{ field }" name="entries">
                <fieldset
                    v-for="(entry, index) in field.value"
                    :key="entry.id"
                    :data-override-id="entry.id"
                    class="border-default grid min-w-0 items-center gap-3 rounded-lg border p-3 lg:grid-cols-[minmax(16rem,1fr)_10rem_10rem_auto]"
                >
                    <legend class="sr-only">{{ entry.name }}</legend>
                    <div class="flex min-w-0 items-center gap-3">
                        <UAvatar
                            :src="entry.image || undefined"
                            alt=""
                            :icon="getCatalogProviderData(entry.primarySource?.providerKey).icon"
                            size="md"
                            :ui="{ image: 'rounded-md' }"
                            class="rounded-md"
                        />
                        <div class="min-w-0">
                            <p class="truncate text-sm font-medium">{{ entry.name }}</p>
                            <p class="text-muted truncate text-xs">
                                {{ entry.primarySource?.publisher?.name || 'Unknown publisher' }} ·
                                {{ getCatalogProviderData(entry.primarySource?.providerKey).label }}
                            </p>
                        </div>
                    </div>
                    <div>
                        <p class="text-muted text-xs">Current category</p>
                        <p class="text-sm">{{ itemCategory[entry.category].label }}</p>
                    </div>
                    <USelect
                        :aria-label="`Category for ${entry.name}`"
                        :aria-invalid="errors.has(entry.id)"
                        :aria-describedby="
                            errors.has(entry.id) ? `${overrideId}-${entry.id}` : undefined
                        "
                        :model-value="entry.pendingCategory"
                        :items="categoryOptions"
                        @update:model-value="setCategory(index, $event)"
                    />
                    <div class="flex gap-2 lg:justify-end">
                        <UButton
                            type="button"
                            icon="mingcute:save-2-line"
                            :aria-label="`Save category override for ${entry.name}`"
                            color="neutral"
                            :loading="saving.has(entry.id)"
                            @click="mutateOverride(index, false)"
                        />
                        <UButton
                            type="button"
                            icon="mingcute:delete-2-line"
                            :aria-label="`Remove category override for ${entry.name}`"
                            color="error"
                            variant="soft"
                            :loading="saving.has(entry.id)"
                            @click="mutateOverride(index, true)"
                        />
                    </div>
                    <p
                        v-if="errors.has(entry.id)"
                        :id="`${overrideId}-${entry.id}`"
                        role="alert"
                        class="text-error text-sm lg:col-span-4"
                    >
                        {{ errors.get(entry.id) }}
                    </p>
                </fieldset>
            </overrideForm.ArrayField>
        </div>
    </UPageCard>
</template>
