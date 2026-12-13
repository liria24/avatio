<script setup lang="ts">
import type {
    EditorContentType,
    EditorProps,
    EditorSuggestionMenuItem,
    EditorToolbarItem,
} from '@nuxt/ui'
import type { Editor } from '@tiptap/vue-3'

const input = defineModel<string>({ default: '' })
const {
    contentType = 'markdown',
    placeholder = 'Type / for commands...',
    editable = true,
    autofocus = false,
    ui,
} = defineProps<
    Pick<EditorProps, 'ui'> & {
        contentType?: EditorContentType
        placeholder?: string
        editable?: boolean
        autofocus?: boolean
    }
>()

const linkOpen = ref(false)
const linkUrl = ref('')

const syncLink = (editor: Editor) => {
    linkUrl.value = (editor.getAttributes('link').href as string | undefined) || ''
}
const setLink = (editor: Editor) => {
    const trimmed = linkUrl.value.trim()
    if (!trimmed || !isSafeHttpUrl(trimmed)) return
    let chain = editor.chain().focus().extendMarkRange('link').setLink({ href: trimmed })
    if (editor.state.selection.empty) chain = chain.insertContent({ type: 'text', text: trimmed })
    chain.run()
    linkOpen.value = false
}
const removeLink = (editor: Editor) => {
    editor
        .chain()
        .focus()
        .extendMarkRange('link')
        .unsetLink()
        .setMeta('preventAutolink', true)
        .run()
    linkUrl.value = ''
    linkOpen.value = false
}

const bubbleToolbarItems: EditorToolbarItem[][] = [
    [
        {
            icon: 'lucide:heading',
            tooltip: { text: 'Headings' },
            content: { align: 'start' },
            items: ([1, 2, 3, 4] as const).map((level) => ({
                kind: 'heading',
                level,
                icon: `lucide:heading-${level}`,
                label: `Heading ${level}`,
            })),
        },
    ],
    (
        [
            ['bold', 'bold', 'Bold'],
            ['italic', 'italic', 'Italic'],
            ['underline', 'underline', 'Underline'],
            ['strike', 'strikethrough', 'Strikethrough'],
            ['code', 'code', 'Code'],
        ] as const
    ).map(([mark, icon, text]) => ({
        kind: 'mark',
        mark,
        icon: `lucide:${icon}`,
        tooltip: { text },
    })),
    [{ slot: 'link' as const, icon: 'lucide:link' }],
]

const suggestionItems: EditorSuggestionMenuItem[][] = [
    [
        { type: 'label', label: 'Text' },
        { kind: 'paragraph', label: 'Paragraph', icon: 'lucide:type' },
        ...([1, 2, 3] as const).map((level) => ({
            kind: 'heading' as const,
            level,
            label: `Heading ${level}`,
            icon: `lucide:heading-${level}`,
        })),
    ],
    [
        { type: 'label', label: 'Lists' },
        { kind: 'bulletList', label: 'Bullet List', icon: 'lucide:list' },
        { kind: 'orderedList', label: 'Numbered List', icon: 'lucide:list-ordered' },
    ],
    [
        { type: 'label', label: 'Insert' },
        { kind: 'blockquote', label: 'Blockquote', icon: 'lucide:text-quote' },
        { kind: 'codeBlock', label: 'Code Block', icon: 'lucide:square-code' },
        { kind: 'horizontalRule', label: 'Divider', icon: 'lucide:separator-horizontal' },
    ],
]
</script>

<template>
    <UEditor
        v-slot="{ editor }"
        v-model="input"
        :content-type="contentType"
        :placeholder
        :editable
        :autofocus
        :spellcheck="false"
        :ui="{
            ...ui,
            root: ui?.root ?? 'flex grow flex-col gap-2',
            content: ui?.content ?? 'flex grow',
            base: ui?.base ?? 'px-2 sm:px-2 *:my-2.5 [&_p]:leading-6',
        }"
    >
        <slot name="top" :editor />
        <slot :editor />
        <UEditorToolbar :editor :items="bubbleToolbarItems" layout="bubble">
            <template #link>
                <UPopover
                    v-model:open="linkOpen"
                    :ui="{ content: 'p-0.5' }"
                    @update:open="(o) => o && syncLink(editor)"
                >
                    <UTooltip text="Link">
                        <UButton
                            icon="lucide:link"
                            color="neutral"
                            active-color="primary"
                            variant="ghost"
                            active-variant="soft"
                            size="sm"
                            :active="editor.isActive('link')"
                            :disabled="
                                !editor.isEditable ||
                                (editor.state.selection.empty && !editor.isActive('link'))
                            "
                        />
                    </UTooltip>
                    <template #content>
                        <UInput
                            v-model="linkUrl"
                            autofocus
                            name="url"
                            type="url"
                            variant="none"
                            placeholder="Paste a link..."
                            @keydown.enter.prevent="setLink(editor)"
                        >
                            <div class="mr-0.5 flex items-center">
                                <UButton
                                    icon="lucide:corner-down-left"
                                    variant="ghost"
                                    size="sm"
                                    :disabled="!linkUrl && !editor.isActive('link')"
                                    title="Apply link"
                                    @click="setLink(editor)"
                                />
                                <USeparator orientation="vertical" class="mx-1 h-6" />
                                <UButton
                                    icon="lucide:trash"
                                    color="neutral"
                                    variant="ghost"
                                    size="sm"
                                    :disabled="!linkUrl && !editor.isActive('link')"
                                    title="Remove link"
                                    @click="removeLink(editor)"
                                />
                            </div>
                        </UInput>
                    </template>
                </UPopover>
            </template>
        </UEditorToolbar>
        <UEditorSuggestionMenu :editor :items="suggestionItems" />
        <UEditorDragHandle :editor class="z-50" />
    </UEditor>
</template>
