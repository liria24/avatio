import type { Ref } from 'vue'

export interface SetupImageUpload {
    id: string
    file: File
    status: 'queued' | 'uploading' | 'failed'
    cancelled: boolean
}

export const useSetupComposeImages = (
    images: Readonly<Ref<string[]>>,
    setImages: (images: string[]) => void,
    metadata: Ref<Record<string, SetupImageMetadata>>,
) => {
    const toast = useToast()
    const { t } = useI18n()
    const uploads = ref<SetupImageUpload[]>([])
    const imageUploading = computed(() =>
        uploads.value.some(({ status }) => status === 'queued' || status === 'uploading'),
    )
    const uploadOrder: string[] = []
    const completedUploads = new Map<string, string>()
    let queue = Promise.resolve()

    const spliceOrder = (id: string) => {
        const idx = uploadOrder.indexOf(id)
        if (idx >= 0) uploadOrder.splice(idx, 1)
    }

    const insertCompletedUpload = (id: string, url: string) => {
        completedUploads.set(id, url)
        const order = uploadOrder.indexOf(id)
        const findPresent = (ids: string[]) =>
            ids
                .map((c) => completedUploads.get(c))
                .find((c): c is string => Boolean(c && images.value.includes(c)))
        const prev = findPresent(uploadOrder.slice(0, order).reverse())
        const next = findPresent(uploadOrder.slice(order + 1))
        const index = prev
            ? images.value.indexOf(prev) + 1
            : next
              ? images.value.indexOf(next)
              : images.value.length
        setImages([...images.value.slice(0, index), url, ...images.value.slice(index)])
    }

    const getImageId = (url: string) => metadata.value[url]?.id ?? url
    const getSelectedImageMetadata = () => {
        const entries = images.value.flatMap((url) =>
            metadata.value[url] ? [[url, metadata.value[url]] as const] : [],
        )
        return entries.length ? Object.fromEntries(entries) : undefined
    }

    const runUpload = async (upload: SetupImageUpload) => {
        if (upload.cancelled) return
        upload.status = 'uploading'
        try {
            const { url, themeColors, ...rest } = await uploadImage(upload.file, 'setup')
            if (upload.cancelled) return
            metadata.value = {
                ...metadata.value,
                [url]: {
                    id: upload.id,
                    objectKey: rest.objectKey,
                    contentType: rest.contentType,
                    size: rest.size,
                    etag: rest.etag,
                    width: rest.width,
                    height: rest.height,
                    themeColors: themeColors.length ? themeColors : null,
                },
            }
            insertCompletedUpload(upload.id, url)
            uploads.value = uploads.value.filter(({ id }) => id !== upload.id)
        } catch (error) {
            if (upload.cancelled) return
            upload.status = 'failed'
            console.error('Error uploading image:', error)
            toast.add({
                icon: 'mingcute:close-line',
                title: t('errors.imageUploadFailed'),
                color: 'error',
            })
        }
    }

    const enqueue = (upload: SetupImageUpload) => {
        queue = queue.then(() => runUpload(upload))
    }

    const processImages = (files: FileList | File[] | null) => {
        const remaining = Math.max(4 - images.value.length - uploads.value.length, 0)
        for (const file of Array.from(files ?? []).slice(0, remaining)) {
            const upload: SetupImageUpload = {
                id: crypto.randomUUID(),
                file,
                status: 'queued',
                cancelled: false,
            }
            uploads.value.push(upload)
            uploadOrder.push(upload.id)
            enqueue(upload)
        }
    }

    const cancelUpload = (id: string) => {
        const upload = uploads.value.find((c) => c.id === id)
        if (upload) upload.cancelled = true
        uploads.value = uploads.value.filter((c) => c.id !== id)
        spliceOrder(id)
    }

    const retryUpload = (id: string) => {
        const upload = uploads.value.find((c) => c.id === id)
        if (!upload || upload.status !== 'failed') return
        upload.status = 'queued'
        enqueue(upload)
    }

    const cancelAllUploads = () => {
        for (const upload of uploads.value) upload.cancelled = true
        uploads.value = []
        uploadOrder.length = 0
        completedUploads.clear()
    }

    const removeImage = (index: number) => {
        const removed = images.value[index]
        if (!removed) return
        const { [removed]: meta, ...rest } = metadata.value
        if (meta?.id && completedUploads.delete(meta.id)) spliceOrder(meta.id)
        metadata.value = rest
        setImages(images.value.filter((_, i) => i !== index))
    }

    return {
        getImageId,
        getSelectedImageMetadata,
        uploads,
        imageUploading,
        processImages,
        cancelUpload,
        cancelAllUploads,
        retryUpload,
        removeImage,
        reorderImages: (next: string[]) => setImages(next),
    }
}
