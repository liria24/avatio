import { createCatalogItemClassifier, createWorkersAiCapabilities } from '@avatio/cloudflare'
import { itemCategories } from '@avatio/core/catalog'
import type { H3Event } from 'nitro/h3'

/** Root composition boundary for semantic AI capabilities. */
export const useAiCapabilities = (event: H3Event) => {
    const binding = getRuntimeEnv(event).AI
    if (!binding)
        throw createError({
            statusCode: 503,
            message: 'AI binding is unavailable in this environment.',
        })
    return createWorkersAiCapabilities({ binding, models: getRuntimeStageConfig(event).aiModels })
}

export const getCatalogItemClassifier = (event: H3Event) => {
    const binding = getRuntimeEnv(event).AI
    if (!binding) return null
    const model = getRuntimeStageConfig(event).aiModels.catalogClassification
    return { classifier: createCatalogItemClassifier({ binding, model, itemCategories }), model }
}

export interface GenerateCatalogDisplayNameParams {
    name: string
    description?: { description: string; readme?: string }
}

export const generateCatalogDisplayName = async (
    db: ReturnType<typeof useDB>,
    params: GenerateCatalogDisplayNameParams,
) => {
    const previousItems = await db.query.catalogItems.findMany({
        where: { displayNameOverride: { isNotNull: true } },
        columns: { displayNameOverride: true },
        with: { sources: { where: { primary: { eq: true } }, columns: { displayName: true } } },
        limit: MAX_ITEMS_PER_SETUP,
    })
    const { catalogDisplayNameGenerator } = useAiCapabilities(useEvent())
    return (
        (await catalogDisplayNameGenerator.generate({
            name: params.name,
            description: params.description?.description,
            readme: params.description?.readme,
            examples: previousItems.map((i) => ({
                name: i.sources[0]?.displayName ?? i.displayNameOverride ?? '',
                displayName: i.displayNameOverride,
            })),
        })) ?? params.name
    )
}
