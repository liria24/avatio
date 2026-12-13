import { bookmarks, catalogItems, itemSources, setupEntries } from '@@/database/schema'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { EmptyFilter } from 'drizzle-orm/relations'
import { z } from 'zod'

const uniqueArrayFilter = z
    .union([z.string().max(100), z.array(z.string().max(100))])
    .transform((v) => [...new Set(Array.isArray(v) ? v : [v])])
    .refine((v) => v.length <= 20, 'Too many filter values.')

const querySchema = z.object({
    q: z.string().max(100).optional(),
    orderBy: z.enum(['createdAt', 'name']).optional(),
    sort: z.enum(['asc', 'desc']).optional().default('desc'),
    username: z.string().max(64).optional(),
    itemId: uniqueArrayFilter.optional(),
    tag: uniqueArrayFilter.optional(),
    bookmarked: z.union([z.boolean(), z.stringbool()]).optional(),
    includePrivate: z.union([z.boolean(), z.stringbool()]).optional(),
    page: z.coerce.number().int().min(1).max(1000).optional().default(1),
    limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(API_LIMIT_MAX)
        .optional()
        .default(SETUPS_API_DEFAULT_LIMIT),
})

export default promiseEventHandler(async ({ event, db }) => {
    const { q, orderBy, sort, username, itemId, tag, bookmarked, includePrivate, page, limit } =
        await validateQuery(querySchema)
    const session = bookmarked || includePrivate ? await getRequestSession(event) : null
    if (bookmarked && !session) throw serverError.unauthorized()
    if ((bookmarked || includePrivate) && session?.user.banned) throw serverError.forbidden()

    const effectiveOrderBy = bookmarked && !orderBy ? 'bookmarkCreatedAt' : orderBy || 'createdAt'
    const offset = (page - 1) * limit
    const shouldShowPrivate =
        (bookmarked && session) ||
        (username && session?.user.username === username && includePrivate === true)

    const rows = await db.query.setups.findMany({
        limit: limit + 1,
        offset,
        where: {
            hidAt: { isNull: true },
            OR:
                shouldShowPrivate && session
                    ? [{ public: { eq: true } }, { userId: { eq: session.user.id } }]
                    : [{ public: { eq: true } }],
            user: {
                OR: [{ banned: { eq: false } }, { banned: { isNull: true } }],
                username: username ? { eq: username } : EmptyFilter,
            },
            RAW: (table) => (q ? searchText(table.name, q) : EmptyFilter),
            entries: itemId
                ? { itemId: { in: Array.isArray(itemId) ? itemId : [itemId] } }
                : EmptyFilter,
            tags: tag ? { tag: { in: Array.isArray(tag) ? tag : [tag] } } : EmptyFilter,
            bookmarks: bookmarked && session ? { userId: { eq: session.user.id } } : EmptyFilter,
        },
        orderBy:
            effectiveOrderBy === 'bookmarkCreatedAt'
                ? (table) =>
                      sql`(SELECT ${bookmarks.createdAt} FROM ${bookmarks} WHERE ${bookmarks.setupId} = ${table.id} AND ${bookmarks.userId} = ${session!.user.id}) ${sort === 'asc' ? sql`ASC` : sql`DESC`}`
                : { [effectiveOrderBy]: sort },
        columns: { id: true, createdAt: true, public: true, name: true },
        with: {
            user: {
                columns: { username: true, name: true, image: true },
                with: { badges: { columns: { badge: true } } },
            },
            images: {
                limit: 1,
                orderBy: { position: 'asc' },
                columns: {
                    id: true,
                    stableId: true,
                    position: true,
                    objectKey: true,
                    themeColors: true,
                    width: true,
                    height: true,
                },
            },
        },
    })

    const hasNext = rows.length > limit
    const pageRows = hasNext ? rows.slice(0, limit) : rows
    const setupIds = pageRows.map((s) => s.id)
    const avatarBySetupId = new Map<
        string,
        { name: string; displayNameOverride: string | null; image: string | null }
    >()

    for (let i = 0; i < setupIds.length; i += 90) {
        const chunk = setupIds.slice(i, i + 90)
        const avatarRows = await db
            .select({
                setupId: setupEntries.setupId,
                itemId: catalogItems.id,
                displayNameOverride: catalogItems.displayNameOverride,
                displayName: itemSources.displayName,
                image: itemSources.image,
            })
            .from(setupEntries)
            .innerJoin(catalogItems, eq(catalogItems.id, setupEntries.itemId))
            .innerJoin(
                itemSources,
                and(
                    eq(itemSources.itemId, catalogItems.id),
                    eq(itemSources.primary, true),
                    eq(itemSources.availability, 'available'),
                ),
            )
            .where(
                and(
                    inArray(setupEntries.setupId, chunk),
                    sql`coalesce(${setupEntries.categoryOverride}, ${catalogItems.categoryOverride}, ${itemSources.mappedCategory}, 'other') = 'avatar'`,
                ),
            )
            .orderBy(asc(setupEntries.position))
        for (const r of avatarRows)
            if (!avatarBySetupId.has(r.setupId))
                avatarBySetupId.set(r.setupId, {
                    name: r.displayNameOverride ?? r.displayName ?? r.itemId,
                    displayNameOverride: r.displayNameOverride,
                    image: r.image,
                })
    }

    const storage = pageRows.some((s) => s.images.length) ? useServerFiles() : undefined
    const data = await Promise.all(
        pageRows.map(async (s) => ({
            ...s,
            images: s.images.length ? await withSetupImageUrls(s.images, storage) : [],
            avatar: avatarBySetupId.get(s.id) ?? null,
        })),
    )

    if (bookmarked === undefined && includePrivate === undefined)
        applyPublicEdgeCache(event, [EDGE_CACHE_TAGS.setups])
    return { data, pagination: { page, limit, hasNext, hasPrev: page > 1 } }
})
