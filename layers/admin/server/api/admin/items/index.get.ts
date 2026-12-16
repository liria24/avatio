import { z } from 'zod'

const availabilityEnum = z.enum(['available', 'withdrawn', 'policy_rejected', 'unknown'])
const query = z.object({
    q: z.string().optional(),
    orderBy: z.enum(['createdAt', 'name']).optional().default('createdAt'),
    sort: z.enum(['asc', 'desc']).optional().default('desc'),
    page: z.coerce.number().min(1).optional().default(1),
    limit: z.coerce.number().min(1).max(API_LIMIT_MAX).optional(),
    manualCategoryOverride: z
        .enum(['true', 'false'])
        .transform((v) => v === 'true')
        .optional()
        .default(false),
    providerKey: z.string().optional(),
    availability: z.union([availabilityEnum, availabilityEnum.array()]).optional(),
})

export default adminEventHandler(async ({ db, event }) => {
    const { limit, availability, ...rest } = await validateQuery(query)
    applyNoStoreCache(event)
    return queryCatalogItems(db, {
        ...rest,
        limit: limit ?? API_LIMIT_MAX,
        availability: availability
            ? Array.isArray(availability)
                ? availability
                : [availability]
            : undefined,
    })
})
