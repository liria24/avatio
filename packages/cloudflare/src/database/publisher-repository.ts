import type {
    PublisherChallengeDetails,
    PublisherOwnershipDetails,
    PublisherRepository,
    PublisherSource,
    PublisherSourceOwnership,
    PublisherSourceSnapshot,
    PublisherVerificationChallenge,
} from '@avatio/core/publishers'
import { and, eq, gt, lt, notExists, or, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { SQLiteAsyncDatabase } from 'drizzle-orm/sqlite-core'

import {
    publishers,
    publisherSourceOwnerships,
    publisherSources,
    publisherVerificationChallenges,
    userBadges,
} from '../../../../database/schema'

type Database = SQLiteAsyncDatabase<'sync' | 'async', unknown>
type ExecuteBatch = (queries: BatchItem<'sqlite'>[]) => Promise<unknown[]>

const MAX_CHALLENGE_FAILURES = 5

const mapSource = (row: typeof publisherSources.$inferSelect): PublisherSource => ({
    ...row,
    metadata: row.metadata ?? {},
})

export class SQLitePublisherRepository implements PublisherRepository {
    readonly #db: Database
    readonly #executeBatch: ExecuteBatch

    constructor(database: Database, executeBatch: ExecuteBatch) {
        this.#db = database
        this.#executeBatch = executeBatch
    }

    async #findSource(providerKey: string, externalId: string) {
        const [source] = await this.#db
            .select()
            .from(publisherSources)
            .where(
                and(
                    eq(publisherSources.providerKey, providerKey),
                    eq(publisherSources.externalId, externalId),
                ),
            )
            .limit(1)
        return source ?? null
    }

    async upsertSource(snapshot: PublisherSourceSnapshot): Promise<PublisherSource> {
        const existing = await this.#findSource(snapshot.providerKey, snapshot.externalId)
        if (existing) {
            const { metadata, ...snapshotFields } = snapshot
            const [updated] = await this.#db
                .update(publisherSources)
                .set({
                    ...snapshotFields,
                    ...(Object.keys(metadata).length ? { metadata } : {}),
                })
                .where(eq(publisherSources.id, existing.id))
                .returning()
            return mapSource(updated ?? existing)
        }

        const publisherId = crypto.randomUUID()
        const sourceId = crypto.randomUUID()
        try {
            await this.#executeBatch([
                this.#db.insert(publishers).values({ id: publisherId }),
                this.#db
                    .insert(publisherSources)
                    .values({ id: sourceId, publisherId, ...snapshot }),
            ])
            return { id: sourceId, publisherId, ...snapshot }
        } catch (error) {
            const raced = await this.#findSource(snapshot.providerKey, snapshot.externalId)
            if (!raced) throw error
            return mapSource(raced)
        }
    }

    async createChallenge(challenge: PublisherVerificationChallenge): Promise<void> {
        await this.#db
            .insert(publisherVerificationChallenges)
            .values({ ...challenge, failedAttempts: challenge.failedAttempts ?? 0 })
    }

    async findChallenge(id: string): Promise<PublisherChallengeDetails | null> {
        const [row] = await this.#db
            .select({ challenge: publisherVerificationChallenges, source: publisherSources })
            .from(publisherVerificationChallenges)
            .innerJoin(
                publisherSources,
                eq(publisherSources.id, publisherVerificationChallenges.publisherSourceId),
            )
            .where(eq(publisherVerificationChallenges.id, id))
            .limit(1)
        return row ? { challenge: row.challenge, source: mapSource(row.source) } : null
    }

    async incrementChallengeFailure(id: string, userId: string): Promise<number> {
        const [updated] = await this.#db
            .update(publisherVerificationChallenges)
            .set({
                failedAttempts: sql`${publisherVerificationChallenges.failedAttempts} + 1`,
            })
            .where(
                and(
                    eq(publisherVerificationChallenges.id, id),
                    eq(publisherVerificationChallenges.userId, userId),
                ),
            )
            .returning({ failedAttempts: publisherVerificationChallenges.failedAttempts })
        return updated?.failedAttempts ?? MAX_CHALLENGE_FAILURES
    }

    async deleteChallenge(id: string, userId: string): Promise<void> {
        await this.#db
            .delete(publisherVerificationChallenges)
            .where(
                and(
                    eq(publisherVerificationChallenges.id, id),
                    eq(publisherVerificationChallenges.userId, userId),
                ),
            )
    }

    async consumeChallengeAndCreateOwnership(
        challenge: PublisherVerificationChallenge,
        verifiedAt: Date,
    ): Promise<PublisherSourceOwnership | null> {
        const ownershipId = crypto.randomUUID()
        const activeChallenge = and(
            eq(publisherVerificationChallenges.id, challenge.id),
            eq(publisherVerificationChallenges.userId, challenge.userId),
            eq(publisherVerificationChallenges.publisherSourceId, challenge.publisherSourceId),
            gt(publisherVerificationChallenges.expiresAt, verifiedAt),
            lt(publisherVerificationChallenges.failedAttempts, MAX_CHALLENGE_FAILURES),
        )
        const [insertedOwnership, , deleted] = await this.#executeBatch([
            this.#db
                .insert(publisherSourceOwnerships)
                .select(
                    this.#db
                        .select({
                            id: sql<string>`${ownershipId}`.as('id'),
                            userId: publisherVerificationChallenges.userId,
                            publisherSourceId: publisherVerificationChallenges.publisherSourceId,
                            method: publisherVerificationChallenges.method,
                            verifiedAt: sql`${verifiedAt.getTime()}`.as('verified_at'),
                        })
                        .from(publisherVerificationChallenges)
                        .where(activeChallenge),
                )
                .onConflictDoNothing()
                .returning(),
            this.#db
                .insert(userBadges)
                .select(
                    this.#db
                        .select({
                            userId: publisherVerificationChallenges.userId,
                            badge: sql<'publisher_owner'>`'publisher_owner'`.as('badge'),
                        })
                        .from(publisherVerificationChallenges)
                        .where(activeChallenge),
                )
                .onConflictDoNothing({ target: [userBadges.userId, userBadges.badge] }),
            this.#db
                .delete(publisherVerificationChallenges)
                .where(activeChallenge)
                .returning({ id: publisherVerificationChallenges.id }),
        ])
        if (!(deleted as { id: string }[])[0]) return null

        const direct = (insertedOwnership as PublisherSourceOwnership[])[0]
        if (direct) return direct

        const [ownership] = await this.#db
            .select()
            .from(publisherSourceOwnerships)
            .where(
                and(
                    eq(publisherSourceOwnerships.userId, challenge.userId),
                    eq(publisherSourceOwnerships.publisherSourceId, challenge.publisherSourceId),
                ),
            )
            .limit(1)
        return ownership ?? null
    }

    async listOwnerships(userId: string): Promise<PublisherOwnershipDetails[]> {
        const rows = await this.#db
            .select({
                ownership: publisherSourceOwnerships,
                source: publisherSources,
                publisher: publishers,
            })
            .from(publisherSourceOwnerships)
            .innerJoin(
                publisherSources,
                eq(publisherSources.id, publisherSourceOwnerships.publisherSourceId),
            )
            .innerJoin(publishers, eq(publishers.id, publisherSources.publisherId))
            .where(eq(publisherSourceOwnerships.userId, userId))
        return rows.map((row) => ({
            ...row.ownership,
            source: mapSource(row.source),
            publisher: row.publisher,
        }))
    }

    async deleteOwnership(id: string, userId: string): Promise<boolean> {
        const [deleted] = await this.#executeBatch([
            this.#db
                .delete(publisherSourceOwnerships)
                .where(
                    and(
                        eq(publisherSourceOwnerships.id, id),
                        eq(publisherSourceOwnerships.userId, userId),
                    ),
                )
                .returning({ id: publisherSourceOwnerships.id }),
            this.#db
                .delete(userBadges)
                .where(
                    and(
                        eq(userBadges.userId, userId),
                        or(
                            eq(userBadges.badge, 'publisher_owner'),
                            eq(userBadges.badge, 'shop_owner'),
                        ),
                        notExists(
                            this.#db
                                .select({ id: publisherSourceOwnerships.id })
                                .from(publisherSourceOwnerships)
                                .where(eq(publisherSourceOwnerships.userId, userId)),
                        ),
                    ),
                ),
        ])
        return Boolean((deleted as { id: string }[])[0])
    }
}
