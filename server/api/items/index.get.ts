import { z } from 'zod'

const query = z.object({
    q: z.string().trim().max(100).optional(),
    orderBy: z.enum(['createdAt', 'name']).optional().default('createdAt'),
    sort: z.enum(['asc', 'desc']).optional().default('desc'),
    category: z
        .union([itemCategorySchema, itemCategorySchema.array()])
        .transform((v) => [...new Set(Array.isArray(v) ? v : [v])])
        .refine((v) => v.length <= 20, 'Too many categories.')
        .optional(),
    page: z.coerce.number().int().min(1).max(1000).optional().default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(API_LIMIT_MAX)
        .optional()
        .default(ITEMS_API_DEFAULT_LIMIT),
})

export default promiseEventHandler<PaginationResponse<CatalogItemView[]>>(async ({ event, db }) => {
    const result = await queryCatalogItems(db, {
        ...(await validateQuery(query)),
        availability: ['available'],
    })
    applyPublicEdgeCache(event, [EDGE_CACHE_TAGS.items])
    return result
})
