import { createCatalogItemClassifier, createWorkersAiCapabilities } from '@avatio/cloudflare'
import { itemCategories } from '@avatio/core/catalog'
import type { H3Event } from 'nitro/h3'

const aiLog = logger('aiCapabilities')

// Static curated few-shot examples prevent untrusted database values from entering prompts.
const CURATED_DISPLAY_NAME_EXAMPLES = [
    { name: '【オリジナル3Dモデル】キプフェル -Kipfel-', displayName: 'キプフェル' },
    { name: 'lilToon - Universal Render Pipeline / Built-in RP Shader', displayName: 'lilToon' },
] as const

/** Root composition boundary for semantic AI capabilities. */
export const useAiCapabilities = (event: H3Event) => {
    const binding = getRuntimeEnv(event).AI
    if (!binding) {
        aiLog.error('Semantic AI service binding is unavailable')
        throw createError({
            statusCode: 503,
            message: 'Semantic AI service is temporarily unavailable.',
        })
    }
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
    _db: ReturnType<typeof useDB>,
    params: GenerateCatalogDisplayNameParams,
) => {
    const { catalogDisplayNameGenerator } = useAiCapabilities(useEvent())
    return (
        (await catalogDisplayNameGenerator.generate({
            name: params.name,
            description: params.description?.description,
            readme: params.description?.readme,
            examples: [...CURATED_DISPLAY_NAME_EXAMPLES],
        })) ?? params.name
    )
}
