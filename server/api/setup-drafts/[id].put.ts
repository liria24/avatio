import { setupDraftImages, setupDrafts, setupImages } from '@@/database/schema'
import { isEmptySetupComposeForm } from '@avatio/core/setups'
import { and, eq, exists, inArray, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { z } from 'zod'

const paramsSchema = z.object({ id: z.uuid() })

const throwRevisionConflict = (currentRevision?: number): never => {
    throw createError({
        statusCode: 409,
        statusMessage: 'Conflict',
        message: 'Draft revision conflict.',
        data: { code: 'DRAFT_REVISION_CONFLICT', currentRevision },
    })
}

export default authedSessionEventHandler(async ({ event, session, db }) => {
    await enforceRateLimit({
        binding: 'RATE_LIMIT_DRAFT',
        key: `drafts:${session.user.id}`,
        event,
    })

    const [{ id }, { expectedRevision, setupId, content: input }] = await Promise.all([
        validateParams(paramsSchema),
        validateBody(setupDraftsUpdateSchema),
    ])
    if (input.points !== undefined && !(await canUseSetupItemPoints(event, session.user)))
        throw serverError.forbidden()

    if (setupId !== null) {
        const ownedSetup = await db.query.setups.findFirst({
            where: { id: { eq: setupId }, userId: { eq: session.user.id } },
            columns: { id: true },
        })
        if (!ownedSetup) throw serverError.notFound()
    }

    const existing = await db.query.setupDrafts.findFirst({
        where: { id: { eq: id }, userId: { eq: session.user.id } },
        columns: { id: true, setupId: true, revision: true, content: true },
    })
    if (existing && existing.setupId !== setupId)
        throw serverError.badRequest({ responseMessage: 'Draft setupId cannot be changed.' })

    const rawImages = input.images
    const rawMeta = input.imageMetadata
    const content = {
        ...input,
        imageMetadata: rawImages.length
            ? Object.fromEntries(
                  rawImages
                      .map((url) => [url, rawMeta?.[url]] as const)
                      .filter((pair): pair is [string, NonNullable<typeof rawMeta>[string]] =>
                          Boolean(pair[1]),
                      ),
              )
            : undefined,
        points:
            input.points ??
            (existing
                ? retainDraftItemPoints(
                      input,
                      setupDraftContentSchema.parse(existing.content).points,
                  )
                : []),
    }

    if (isEmptySetupComposeForm(content)) {
        if (!existing) {
            if (expectedRevision !== 0) throwRevisionConflict(0)
            return null
        }
        const [deleted] = await db
            .delete(setupDrafts)
            .where(
                and(
                    eq(setupDrafts.id, id),
                    eq(setupDrafts.userId, session.user.id),
                    eq(setupDrafts.revision, expectedRevision),
                ),
            )
            .returning({ id: setupDrafts.id })
        if (!deleted) throwRevisionConflict(existing.revision)
        return null
    }

    const images = content.images.map((url) => {
        const objectKey = content.imageMetadata?.[url]?.objectKey
        if (!objectKey)
            throw serverError.badRequest({
                responseMessage: 'Image metadata is required for uploaded setup images.',
            })
        return objectKey
    })
    if (new Set(images).size !== images.length)
        throw serverError.badRequest({ responseMessage: 'Duplicate setup image.' })

    const claimedSetupImages = images.length
        ? await db
              .select({ objectKey: setupImages.objectKey, setupId: setupImages.setupId })
              .from(setupImages)
              .where(inArray(setupImages.objectKey, images))
        : []
    if (claimedSetupImages.some((img) => img.setupId !== setupId))
        throw serverError.badRequest({ responseMessage: 'Setup image belongs to another setup.' })
    const allowedExistingKeys = new Set(claimedSetupImages.map((img) => img.objectKey))
    if (
        images.some(
            (key) => !allowedExistingKeys.has(key) && !isUserSetupImageKey(key, session.user.id),
        )
    )
        throw serverError.badRequest({ responseMessage: 'Invalid image key.' })

    if (!existing) {
        if (expectedRevision !== 0) throwRevisionConflict(0)
        const currentCount = await db.$count(setupDrafts, eq(setupDrafts.userId, session.user.id))
        if (currentCount >= MAX_SETUP_DRAFTS)
            throw serverError.badRequest({
                responseMessage: 'You have reached the maximum number of setup drafts allowed.',
            })
        await executeAppBatch(db, [
            db
                .insert(setupDrafts)
                .values({ id, userId: session.user.id, setupId, revision: 1, content }),
            ...images.map((objectKey) =>
                db
                    .insert(setupDraftImages)
                    .values({ id: crypto.randomUUID(), setupDraftId: id, objectKey }),
            ),
        ])
        if (
            (await db.$count(setupDrafts, eq(setupDrafts.userId, session.user.id))) >
            MAX_SETUP_DRAFTS
        ) {
            await db
                .delete(setupDrafts)
                .where(and(eq(setupDrafts.id, id), eq(setupDrafts.userId, session.user.id)))
            throw serverError.badRequest({
                responseMessage: 'You have reached the maximum number of setup drafts allowed.',
            })
        }
        return { id, revision: 1 }
    }

    if (existing.revision !== expectedRevision) throwRevisionConflict(existing.revision)
    const revision = expectedRevision + 1
    const currentSave = and(
        eq(setupDrafts.id, id),
        eq(setupDrafts.userId, session.user.id),
        eq(setupDrafts.revision, revision),
        eq(setupDrafts.content, content),
    )
    const queries: BatchItem<'sqlite'>[] = [
        db
            .update(setupDrafts)
            .set({ setupId, content, revision, updatedAt: new Date() })
            .where(
                and(
                    eq(setupDrafts.id, id),
                    eq(setupDrafts.userId, session.user.id),
                    eq(setupDrafts.revision, expectedRevision),
                ),
            )
            .returning({ id: setupDrafts.id }),
        db
            .delete(setupDraftImages)
            .where(
                and(
                    eq(setupDraftImages.setupDraftId, id),
                    exists(db.select({ id: setupDrafts.id }).from(setupDrafts).where(currentSave)),
                ),
            ),
        ...images.map((objectKey) =>
            db.insert(setupDraftImages).select(
                db
                    .select({
                        id: sql<string>`${crypto.randomUUID()}`.as('id'),
                        setupDraftId: setupDrafts.id,
                        objectKey: sql<string>`${objectKey}`.as('object_key'),
                    })
                    .from(setupDrafts)
                    .where(currentSave),
            ),
        ),
    ]
    const [updated] = await executeAppBatch(db, queries)
    if (!(updated as { id: string }[] | undefined)?.[0]) throwRevisionConflict()
    return { id, revision }
})
