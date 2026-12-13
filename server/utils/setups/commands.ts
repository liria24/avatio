import type { CacheInvalidationInput } from '@avatio/core'
import { and, eq, inArray, notInArray } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { nanoid } from 'nanoid'
import type { H3Event } from 'nitro/h3'
import type { z } from 'zod'
import {
    catalogItems,
    setupCoauthors,
    setupEntries,
    setupEntryShapekeys,
    setupImages,
    setups,
    setupTags,
    users,
} from '~~/database/schema'

import { createSetupPointStatements, updateSetupPointStatements } from './itemPoints'

type CreateSetupInput = z.infer<typeof setupsInsertSchema>
type UpdateSetupInput = z.infer<typeof setupsUpdateSchema>
interface SetupCommandContext {
    event: H3Event
    db: AppDatabase
    user: { id: string; role?: string | null }
    includeItemPoints?: boolean
}

// D1 limits each statement to 100 binds (7/entry -> 14, 3/shapekey -> 33).
const pushChunks = <T>(
    queries: BatchItem<'sqlite'>[],
    rows: T[],
    size: number,
    build: (chunk: T[]) => BatchItem<'sqlite'>,
) => {
    for (let i = 0; i < rows.length; i += size) queries.push(build(rows.slice(i, i + size)))
}

const finishSetupMutation = async (
    context: SetupCommandContext,
    id: string,
    resources: CacheInvalidationInput,
    reason: string,
) => {
    const [, projection] = await Promise.all([
        invalidateCacheResources(context.event, resources, reason),
        querySetupProjection(
            context.db,
            id,
            { userId: context.user.id, role: context.user.role },
            context.includeItemPoints,
        ),
    ])
    if (!projection) throw serverError.internalServerError()
    return projection.setup
}

const prepareEntries = async (
    db: ReturnType<typeof useDB>,
    setupId: string,
    input: Pick<CreateSetupInput, 'items'>,
    isCreate: boolean,
) => {
    const itemIds = [...new Set(input.items.map((item) => item.itemId))]
    if (itemIds.length !== input.items.length)
        throw serverError.badRequest({ responseMessage: 'Duplicate CatalogItem ID.' })
    const clientEntryIds = input.items.flatMap((i) => (i.id ? [i.id] : []))
    if (clientEntryIds.length && new Set(clientEntryIds).size !== clientEntryIds.length)
        throw serverError.badRequest({ responseMessage: 'Duplicate SetupEntry ID.' })

    const [found, existingClientEntries] = await Promise.all([
        itemIds.length
            ? db
                  .select({ id: catalogItems.id })
                  .from(catalogItems)
                  .where(inArray(catalogItems.id, itemIds))
            : Promise.resolve([]),
        isCreate && clientEntryIds.length
            ? db
                  .select({ id: setupEntries.id })
                  .from(setupEntries)
                  .where(inArray(setupEntries.id, clientEntryIds))
            : Promise.resolve([]),
    ])
    if (found.length !== itemIds.length)
        throw serverError.badRequest({ responseMessage: 'Unknown CatalogItem ID.' })
    if (existingClientEntries.length)
        throw serverError.badRequest({ responseMessage: 'SetupEntry ID already exists.' })

    const entries = input.items.map((item, position) => ({
        id: item.id ?? nanoid(12),
        setupId,
        itemId: item.itemId,
        position,
        categoryOverride: item.category ?? null,
        note: item.note,
        unsupported: item.category === 'avatar' ? false : item.unsupported,
    }))
    if (new Set(entries.map((e) => e.id)).size !== entries.length)
        throw serverError.badRequest({ responseMessage: 'Duplicate SetupEntry ID.' })
    const shapekeys = input.items.flatMap((item, i) =>
        (item.shapekeys ?? []).map((s) => ({ setupEntryId: entries[i]!.id, ...s })),
    )
    return { entries, shapekeys }
}

const normalizeTags = (tags?: CreateSetupInput['tags']) =>
    tags === undefined
        ? undefined
        : [...new Set(tags.map((t) => t.tag.trim()).filter(Boolean))].map((tag) => ({ tag }))

const prepareCoauthors = async (
    db: ReturnType<typeof useDB>,
    ownerUserId: string,
    coauthors?: CreateSetupInput['coauthors'],
) => {
    if (coauthors === undefined) return undefined
    const unique = Array.from(new Map(coauthors.map((c) => [c.userId, c])).values())
    if (unique.some((c) => c.userId === ownerUserId))
        throw serverError.badRequest({ responseMessage: 'You cannot add yourself as a coauthor.' })
    if (unique.length) {
        const found = await db
            .select({ id: users.id, banned: users.banned })
            .from(users)
            .where(
                inArray(
                    users.id,
                    unique.map((c) => c.userId),
                ),
            )
        if (found.length !== unique.length || found.some((u) => u.banned))
            throw serverError.badRequest({ responseMessage: 'Invalid or banned coauthor.' })
    }
    return unique
}

const pushTagsAndCoauthors = (
    queries: BatchItem<'sqlite'>[],
    db: AppDatabase,
    setupId: string,
    input: Pick<UpdateSetupInput, 'tags' | 'coauthors'>,
    replace: boolean,
) => {
    if (input.tags !== undefined) {
        if (replace) queries.push(db.delete(setupTags).where(eq(setupTags.setupId, setupId)))
        if (input.tags.length)
            queries.push(
                db.insert(setupTags).values(input.tags.map((t) => ({ setupId, tag: t.tag }))),
            )
    }
    if (input.coauthors !== undefined) {
        if (replace)
            queries.push(db.delete(setupCoauthors).where(eq(setupCoauthors.setupId, setupId)))
        if (input.coauthors.length)
            queries.push(
                db
                    .insert(setupCoauthors)
                    .values(
                        input.coauthors.map((c) => ({ setupId, userId: c.userId, note: c.note })),
                    ),
            )
    }
}

export const createSetup = async (
    context: SetupCommandContext,
    input: CreateSetupInput,
    setupId: string,
    idempotency: IdempotencyClaim,
): Promise<Setup> => {
    const { db, user } = context
    const [imageData, { entries, shapekeys }, coauthors] = await Promise.all([
        resolveSetupImageData(db, {
            userId: user.id,
            images: input.images,
            imageMetadata: input.imageMetadata,
        }),
        prepareEntries(db, setupId, input, true),
        prepareCoauthors(db, user.id, input.coauthors),
    ])
    const tags = normalizeTags(input.tags)
    const queries: BatchItem<'sqlite'>[] = [
        db.insert(setups).values({
            id: setupId,
            userId: user.id,
            public: input.public,
            name: input.name,
            description: input.description,
            idempotencyRequestId: idempotency.id,
        }),
    ]
    pushChunks(queries, entries, 14, (rows) => db.insert(setupEntries).values(rows))
    pushChunks(queries, shapekeys, 33, (rows) => db.insert(setupEntryShapekeys).values(rows))
    if (imageData.length)
        queries.push(db.insert(setupImages).values(imageData.map((img) => ({ ...img, setupId }))))
    queries.push(
        ...createSetupPointStatements(
            db,
            setupId,
            input.points,
            entries.map((e) => e.id),
            imageData.map((i) => i.stableId),
        ),
    )
    pushTagsAndCoauthors(queries, db, setupId, { tags, coauthors }, false)
    queries.push(completeIdempotencyRequest(db, idempotency, { id: setupId }))

    await executeAppBatch(db, queries)
    return finishSetupMutation(
        context,
        setupId,
        { collections: [EDGE_CACHE_TAGS.popularAvatars, EDGE_CACHE_TAGS.setups] },
        'setup create',
    )
}

export const updateSetup = async (
    context: SetupCommandContext,
    id: string,
    input: UpdateSetupInput,
): Promise<Setup> => {
    const { db, user } = context
    const [existing] = await db
        .select({ userId: setups.userId })
        .from(setups)
        .where(eq(setups.id, id))
        .limit(1)
    if (!existing || existing.userId !== user.id) throw serverError.notFound()

    const updateData: Partial<
        Pick<typeof setups.$inferInsert, 'public' | 'name' | 'description' | 'updatedAt'>
    > = {
        ...(input.public !== undefined && { public: input.public }),
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description }),
    }
    const hasRelationalChanges =
        input.items.length > 0 ||
        input.images !== undefined ||
        input.tags !== undefined ||
        input.coauthors !== undefined ||
        input.points !== undefined

    const [imageData, { entries, shapekeys }, coauthors] = await Promise.all([
        input.images === undefined
            ? Promise.resolve(undefined)
            : resolveSetupImageData(db, {
                  userId: user.id,
                  setupId: id,
                  images: input.images,
                  imageMetadata: input.imageMetadata,
              }),
        prepareEntries(db, id, input, false),
        prepareCoauthors(db, user.id, input.coauthors),
    ])
    const tags = normalizeTags(input.tags)
    const entryIds = entries.map((e) => e.id)
    const claimedEntries = await db
        .select({
            id: setupEntries.id,
            setupId: setupEntries.setupId,
            itemId: setupEntries.itemId,
        })
        .from(setupEntries)
        .where(inArray(setupEntries.id, entryIds))
    if (claimedEntries.some(({ setupId }) => setupId !== id))
        throw serverError.badRequest({ responseMessage: 'SetupEntry ID belongs to another setup.' })
    const claimedById = new Map(claimedEntries.map((e) => [e.id, e]))
    if (
        entries.some((entry) => {
            const prev = claimedById.get(entry.id)
            return prev !== undefined && prev.itemId !== entry.itemId
        })
    )
        throw serverError.badRequest({ responseMessage: 'SetupEntry itemId cannot be changed.' })
    const pointStatements = await updateSetupPointStatements(
        db,
        id,
        input.points,
        entryIds,
        imageData?.map((i) => i.stableId),
    )

    const queries: BatchItem<'sqlite'>[] = []
    if (Object.keys(updateData).length || hasRelationalChanges) {
        updateData.updatedAt = new Date()
        queries.push(
            db
                .update(setups)
                .set(updateData)
                .where(and(eq(setups.id, id), eq(setups.userId, user.id)))
                .returning({ id: setups.id }),
        )
    }

    queries.push(
        db
            .delete(setupEntries)
            .where(and(eq(setupEntries.setupId, id), notInArray(setupEntries.id, entryIds))),
    )
    const existingEntryIds = new Set(claimedEntries.map((e) => e.id))
    for (const entry of entries)
        if (existingEntryIds.has(entry.id))
            queries.push(
                db
                    .update(setupEntries)
                    .set(entry)
                    .where(and(eq(setupEntries.id, entry.id), eq(setupEntries.setupId, id))),
            )
    pushChunks(
        queries,
        entries.filter((e) => !existingEntryIds.has(e.id)),
        14,
        (rows) => db.insert(setupEntries).values(rows),
    )
    queries.push(
        db.delete(setupEntryShapekeys).where(inArray(setupEntryShapekeys.setupEntryId, entryIds)),
    )
    pushChunks(queries, shapekeys, 33, (rows) => db.insert(setupEntryShapekeys).values(rows))

    if (input.images !== undefined && imageData !== undefined) {
        const retainedIds = imageData.flatMap((img) => (img.id ? [img.id] : []))
        queries.push(
            db
                .delete(setupImages)
                .where(
                    retainedIds.length
                        ? and(eq(setupImages.setupId, id), notInArray(setupImages.id, retainedIds))
                        : eq(setupImages.setupId, id),
                ),
        )
        for (const img of imageData)
            if (img.id)
                queries.push(
                    db
                        .update(setupImages)
                        .set({ stableId: img.stableId, position: img.position })
                        .where(and(eq(setupImages.id, img.id), eq(setupImages.setupId, id))),
                )
        const newImages = imageData.filter((img) => !img.id)
        if (newImages.length)
            queries.push(
                db.insert(setupImages).values(newImages.map((img) => ({ setupId: id, ...img }))),
            )
    }
    queries.push(...pointStatements)
    pushTagsAndCoauthors(queries, db, id, { tags, coauthors }, true)

    const [updatedRows] = await executeAppBatch(db, queries)
    if (!(updatedRows as { id: string }[] | undefined)?.[0]) throw serverError.notFound()
    return finishSetupMutation(
        context,
        id,
        { setups: [id], collections: [EDGE_CACHE_TAGS.popularAvatars, EDGE_CACHE_TAGS.setups] },
        'setup update',
    )
}
