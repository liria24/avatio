import { resolveEffectiveCategory } from '@avatio/core/catalog'
import { and, asc, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import {
    catalogItems,
    itemSources,
    publisherSources,
    setupEntries,
    setups,
    users,
} from '~~/database/schema'
import type { AdminCatalogItemView, CatalogItemView } from '~~/shared/types/catalog'

export const catalogItemRelations = { sources: { with: { publisherSource: true } } } as const

type PublisherProjection = Pick<
    typeof publisherSources.$inferSelect,
    'id' | 'providerKey' | 'externalId' | 'canonicalUrl' | 'name' | 'image' | 'providerVerified'
>
type CatalogSourceProjection = Pick<
    typeof itemSources.$inferSelect,
    | 'id'
    | 'providerKey'
    | 'externalId'
    | 'canonicalUrl'
    | 'displayName'
    | 'image'
    | 'price'
    | 'popularityCount'
    | 'nsfw'
    | 'mappedCategory'
    | 'primary'
    | 'availability'
    | 'syncState'
> & {
    metadata?: Record<string, unknown> | null
    forks?: number | null
    version?: string | null
    contributorsJson?: string | null
    publisherSource: PublisherProjection | null
}
type CatalogRow = Pick<
    typeof catalogItems.$inferSelect,
    'id' | 'createdAt' | 'updatedAt' | 'displayNameOverride' | 'categoryOverride'
> & { sources: CatalogSourceProjection[] }

const parseContributors = (raw: unknown) => {
    let parsed: unknown = raw
    if (typeof raw === 'string') {
        try {
            parsed = JSON.parse(raw)
        } catch {
            return undefined
        }
    }
    if (!Array.isArray(parsed)) return undefined
    return parsed.flatMap((v: unknown) =>
        v && typeof v === 'object' && 'name' in v && typeof v.name === 'string'
            ? [
                  {
                      name: v.name,
                      ...('avatarUrl' in v && typeof v.avatarUrl === 'string'
                          ? { avatarUrl: v.avatarUrl }
                          : {}),
                  },
              ]
            : [],
    )
}

export const projectCatalogItem = (item: CatalogRow): CatalogItemView => {
    const s = item.sources.find((c) => c.primary)
    const p = s?.publisherSource
    const meta = s?.metadata ?? undefined
    return {
        id: item.id,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
        name: item.displayNameOverride ?? s?.displayName ?? item.id,
        displayNameOverride: item.displayNameOverride,
        category: resolveEffectiveCategory({
            catalogOverride: item.categoryOverride,
            primarySourceCategory: s?.mappedCategory,
        }),
        image: s?.image ?? null,
        nsfw: s?.nsfw ?? false,
        primarySource: s
            ? {
                  id: s.id,
                  providerKey: s.providerKey,
                  externalId: s.externalId,
                  canonicalUrl: s.canonicalUrl,
                  availability: s.availability,
                  syncState: s.syncState,
                  price: s.price,
                  popularityCount: s.popularityCount,
                  publisher: p
                      ? {
                            id: p.id,
                            providerKey: p.providerKey,
                            externalId: p.externalId,
                            canonicalUrl: p.canonicalUrl,
                            name: p.name,
                            image: p.image,
                            providerVerified: p.providerVerified,
                        }
                      : null,
                  forks:
                      typeof s.forks === 'number'
                          ? s.forks
                          : typeof meta?.forks === 'number'
                            ? meta.forks
                            : undefined,
                  version:
                      typeof s.version === 'string'
                          ? s.version
                          : typeof meta?.version === 'string'
                            ? meta.version
                            : undefined,
                  contributors: parseContributors(s.contributorsJson ?? meta?.contributors),
              }
            : null,
    }
}

const findCatalogItem = (db: AppDatabase, id: string) =>
    db.query.catalogItems.findFirst({ where: { id: { eq: id } }, with: catalogItemRelations })

export const queryCatalogItem = async (db: AppDatabase, id: string) => {
    const item = await findCatalogItem(db, id)
    return item ? projectCatalogItem(item) : null
}

export const queryAdminCatalogItem = async (
    db: AppDatabase,
    id: string,
): Promise<AdminCatalogItemView | null> => {
    const item = await findCatalogItem(db, id)
    return item
        ? {
              ...projectCatalogItem(item),
              manualCategoryOverride:
                  item.categoryOverrideOrigin === 'manual' ? item.categoryOverride : null,
          }
        : null
}

const ftsTrigramMatch = (query: string) =>
    sql`${catalogItems.id} IN (SELECT item_id FROM catalog_items_fts WHERE catalog_items_fts MATCH ${`"${query.replaceAll('"', '""')}"`})`

export const queryCatalogItems = async (
    db: AppDatabase,
    input: {
        q?: string
        category?: ItemCategory[]
        providerKey?: string
        availability?: CatalogSourceView['availability'][]
        orderBy?: 'createdAt' | 'name' | 'popular'
        sort?: 'asc' | 'desc'
        page?: number
        limit: number
        ownerId?: string
        publicAvatars?: boolean
        suggestedByOwnerId?: string
        manualCategoryOverride?: boolean
    },
) => {
    const page = input.page ?? 1
    const offset = (page - 1) * input.limit
    const query = input.q?.trim()
    const category = sql<ItemCategory>`coalesce(${catalogItems.categoryOverride}, ${itemSources.mappedCategory}, 'other')`
    const needsAvatarCounts = Boolean(
        input.ownerId || input.publicAvatars || input.orderBy === 'popular',
    )
    const needsOwnerCounts = Boolean(input.suggestedByOwnerId)

    const avatarCountsCte = db.$with('avatar_counts').as(
        db
            .select({ itemId: setupEntries.itemId, cnt: count().as('cnt') })
            .from(setupEntries)
            .innerJoin(setups, eq(setups.id, setupEntries.setupId))
            .innerJoin(users, eq(users.id, setups.userId))
            .innerJoin(catalogItems, eq(catalogItems.id, setupEntries.itemId))
            .innerJoin(
                itemSources,
                and(eq(itemSources.itemId, catalogItems.id), eq(itemSources.primary, true)),
            )
            .where(
                and(
                    sql`coalesce(${setupEntries.categoryOverride}, ${catalogItems.categoryOverride}, ${itemSources.mappedCategory}, 'other') = 'avatar'`,
                    or(eq(users.banned, false), isNull(users.banned)),
                    input.ownerId
                        ? eq(setups.userId, input.ownerId)
                        : and(eq(setups.public, true), isNull(setups.hidAt)),
                ),
            )
            .groupBy(setupEntries.itemId),
    )
    const ownerCountsCte = db.$with('owner_counts').as(
        db
            .select({ itemId: setupEntries.itemId, cnt: count().as('cnt') })
            .from(setupEntries)
            .innerJoin(setups, eq(setups.id, setupEntries.setupId))
            .where(
                input.suggestedByOwnerId ? eq(setups.userId, input.suggestedByOwnerId) : undefined,
            )
            .groupBy(setupEntries.itemId),
    )

    const effectiveName = sql`coalesce(${catalogItems.displayNameOverride}, ${itemSources.displayName})`
    const ordering = query
        ? sql<number>`case when ${effectiveName} = ${query} then 0 when ${searchText(effectiveName, query, 'starts_with')} then 1 when ${publisherSources.name} = ${query} then 2 when ${searchText(publisherSources.name, query, 'starts_with')} then 3 else 4 end`
        : input.suggestedByOwnerId
          ? sql<number>`coalesce(${ownerCountsCte.cnt}, 0)`
          : input.orderBy === 'name'
            ? effectiveName
            : input.orderBy === 'popular'
              ? sql<number>`coalesce(${avatarCountsCte.cnt}, 0)`
              : catalogItems.createdAt

    const ctes = [
        ...(needsAvatarCounts ? [avatarCountsCte] : []),
        ...(needsOwnerCounts ? [ownerCountsCte] : []),
    ]
    const baseQuery = (ctes.length ? db.with(...ctes) : db)
        .select({
            item: {
                id: catalogItems.id,
                createdAt: catalogItems.createdAt,
                updatedAt: catalogItems.updatedAt,
                displayNameOverride: catalogItems.displayNameOverride,
                categoryOverride: catalogItems.categoryOverride,
                categoryOverrideOrigin: catalogItems.categoryOverrideOrigin,
            },
            source: {
                id: itemSources.id,
                providerKey: itemSources.providerKey,
                externalId: itemSources.externalId,
                canonicalUrl: itemSources.canonicalUrl,
                displayName: itemSources.displayName,
                image: itemSources.image,
                price: itemSources.price,
                popularityCount: itemSources.popularityCount,
                nsfw: itemSources.nsfw,
                mappedCategory: itemSources.mappedCategory,
                primary: itemSources.primary,
                availability: itemSources.availability,
                syncState: itemSources.syncState,
                forks: sql<number | null>`json_extract(${itemSources.metadata}, '$.forks')`,
                version: sql<string | null>`json_extract(${itemSources.metadata}, '$.version')`,
                contributorsJson: sql<
                    string | null
                >`json_extract(${itemSources.metadata}, '$.contributors')`,
            },
            publisher: {
                id: publisherSources.id,
                providerKey: publisherSources.providerKey,
                externalId: publisherSources.externalId,
                canonicalUrl: publisherSources.canonicalUrl,
                name: publisherSources.name,
                image: publisherSources.image,
                providerVerified: publisherSources.providerVerified,
            },
            total: sql<number>`count(*) over()`,
        })
        .from(catalogItems)
        .innerJoin(
            itemSources,
            and(eq(itemSources.itemId, catalogItems.id), eq(itemSources.primary, true)),
        )
        .leftJoin(publisherSources, eq(publisherSources.id, itemSources.publisherSourceId))

    const withAvatarJoin =
        input.ownerId || input.publicAvatars
            ? baseQuery.innerJoin(avatarCountsCte, eq(avatarCountsCte.itemId, catalogItems.id))
            : needsAvatarCounts
              ? baseQuery.leftJoin(avatarCountsCte, eq(avatarCountsCte.itemId, catalogItems.id))
              : baseQuery
    const withAllJoins = needsOwnerCounts
        ? withAvatarJoin.innerJoin(ownerCountsCte, eq(ownerCountsCte.itemId, catalogItems.id))
        : withAvatarJoin

    const data = await withAllJoins
        .where(
            and(
                query
                    ? query.length >= 3
                        ? ftsTrigramMatch(query)
                        : or(
                              searchText(itemSources.displayName, query),
                              searchText(catalogItems.displayNameOverride, query),
                              searchText(publisherSources.name, query),
                              searchText(itemSources.metadata, query),
                          )
                    : undefined,
                input.category?.length && !input.ownerId && !input.publicAvatars
                    ? inArray(category, input.category)
                    : undefined,
                input.providerKey ? eq(itemSources.providerKey, input.providerKey) : undefined,
                input.availability?.length
                    ? inArray(itemSources.availability, input.availability)
                    : undefined,
                input.manualCategoryOverride
                    ? eq(catalogItems.categoryOverrideOrigin, 'manual')
                    : undefined,
            ),
        )
        .orderBy(
            query || input.sort === 'asc' ? asc(ordering) : desc(ordering),
            ...(query ? [desc(itemSources.popularityCount)] : []),
            asc(catalogItems.id),
        )
        .limit(input.limit)
        .offset(offset)

    return {
        data: data.map((row) => ({
            ...projectCatalogItem({
                ...row.item,
                sources: [
                    { ...row.source, publisherSource: row.publisher?.id ? row.publisher : null },
                ],
            }),
            manualCategoryOverride:
                row.item.categoryOverrideOrigin === 'manual' ? row.item.categoryOverride : null,
        })),
        pagination: createPagination(data[0]?.total ?? 0, page, input.limit, offset),
    }
}
