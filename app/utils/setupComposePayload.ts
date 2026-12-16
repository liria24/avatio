import type { SetupComposeForm, SetupDraftContent } from '@avatio/core/setups'

import type { Setup, SetupImageMetadata } from '../../shared/types/database'

export const buildDraftImageMetadata = (
    content: SetupDraftContent,
): Record<string, SetupImageMetadata> =>
    Object.fromEntries(
        content.images.map((url) => [
            url,
            {
                ...content.imageMetadata?.[url],
                id: content.imageMetadata?.[url]?.id ?? crypto.randomUUID(),
            },
        ]),
    ) as Record<string, SetupImageMetadata>

export const normalizeDraftFormValues = (content: SetupDraftContent): SetupComposeForm => {
    const { imageMetadata: _, ...formValues } = content
    return {
        ...formValues,
        items: formValues.items.map((e) => ({ ...e, id: e.id ?? crypto.randomUUID() })),
        points: formValues.points ?? [],
    }
}

export const mapSetupToDraftContent = (setup: Setup): SetupDraftContent => ({
    public: setup.public,
    name: setup.name,
    description: setup.description ?? '',
    images: setup.images?.map(({ url }) => url) ?? [],
    tags: setup.tags ?? [],
    coauthors:
        setup.coauthors?.map(({ user, note }) => ({
            userId: user.id,
            username: user.username,
            note: note ?? '',
        })) ?? [],
    items: setup.entries.map((i) => ({
        id: i.id,
        itemId: i.catalogItem.id,
        category: i.category,
        note: i.note ?? '',
        unsupported: i.unsupported ?? false,
        shapekeys: i.shapekeys ?? [],
    })),
    points: setup.points ?? [],
    imageMetadata: Object.fromEntries(
        (setup.images ?? []).map((img) => [
            img.url,
            {
                id: img.id,
                objectKey: img.objectKey,
                contentType: img.contentType ?? undefined,
                size: img.size ?? undefined,
                etag: img.etag ?? undefined,
                width: img.width,
                height: img.height,
                themeColors: img.themeColors ?? null,
            },
        ]),
    ),
})

export const buildSetupPublishPayload = (
    values: SetupComposeForm,
    imageMetadata: Record<string, SetupImageMetadata> | undefined,
    includeItemPoints = true,
) => ({
    public: values.public,
    name: values.name,
    description: values.description,
    items: values.items,
    images: values.images,
    imageMetadata,
    ...(includeItemPoints && { points: values.points }),
    tags: values.tags.map((tag) => ({ tag })),
    coauthors: values.coauthors.map(({ userId, note }) => ({ userId, note: note || undefined })),
})
