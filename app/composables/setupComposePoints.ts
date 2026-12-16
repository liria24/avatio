import type { Ref } from 'vue'

import type { SetupImageMetadata, SetupPoint } from '../../shared/types/database'

interface SetupPointEditorState {
    id: string
    url: string
    width?: number
    height?: number
    placingEntryId?: string
}

export const useSetupComposePoints = ({
    images,
    points,
    setPoints,
    imageMetadata,
    getImageId,
    isBusy,
}: {
    images: Readonly<Ref<string[]>>
    points: Readonly<Ref<SetupPoint[]>>
    setPoints: (points: SetupPoint[]) => void
    imageMetadata: Readonly<Ref<Record<string, SetupImageMetadata>>>
    getImageId: (url: string) => string
    isBusy: () => boolean
}) => {
    const pointEditor = shallowRef<SetupPointEditorState>()
    const closeImagePoints = () => (pointEditor.value = undefined)

    const openImagePoints = (url: string, placingEntryId?: string) => {
        if (!images.value.includes(url) || isBusy()) return
        const meta = imageMetadata.value[url]
        pointEditor.value = {
            id: getImageId(url),
            url,
            width: meta?.width,
            height: meta?.height,
            placingEntryId,
        }
    }
    const updateImagePoints = (imageId: string, nextPoints: SetupPoint[]) => {
        if (pointEditor.value?.id !== imageId || isBusy()) return
        const other = points.value.filter((p) => p.imageId !== imageId)
        if (other.length + nextPoints.length > 128) return
        setPoints([...other, ...copySetupPoints(nextPoints)])
    }
    const removeEntryPoints = (entryId: string) => {
        closeImagePoints()
        setPoints(points.value.filter((p) => p.entryId !== entryId))
    }
    const removeImagePoints = (url?: string) => {
        closeImagePoints()
        if (url) setPoints(points.value.filter((p) => p.imageId !== getImageId(url)))
    }

    return {
        pointEditor,
        closeImagePoints,
        openImagePoints,
        updateImagePoints,
        removeEntryPoints,
        removeImagePoints,
    }
}
