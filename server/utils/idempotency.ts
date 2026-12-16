import { and, eq, lte } from 'drizzle-orm'
import type { H3Event } from 'nitro/h3'
import { z } from 'zod'
import { idempotencyRequests } from '~~/database/schema'

const IDEMPOTENCY_LEASE_MS = 5 * 60 * 1000
const IDEMPOTENCY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const MAX_RECLAIM_ATTEMPTS = 5
const idempotencyKeySchema = z.uuid()
type JsonValue = boolean | number | string | null | { [key: string]: JsonValue } | JsonValue[]

const normalizeForHash = (v: unknown): JsonValue => {
    if (v === null || typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string')
        return v
    if (v instanceof Date) return v.toISOString()
    if (Array.isArray(v)) return v.map(normalizeForHash)
    if (typeof v === 'object')
        return Object.fromEntries(
            Object.entries(v)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([k, c]) => [k, normalizeForHash(c)]),
        )
    return JSON.stringify(v) ?? typeof v
}

const hashRequestBody = async (body: unknown) => {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify(normalizeForHash(body))),
    )
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const conflict = (event: H3Event, message: string, retryAfter?: number): never => {
    if (retryAfter !== undefined) setResponseHeader(event, 'Retry-After', String(retryAfter))
    throw createError({ statusCode: 409, statusMessage: 'Conflict', message })
}

export interface IdempotencyClaim {
    id: string
    key: string
    resourceId: string | null
    replay: boolean
    response: unknown
    statusCode: number | null
}
interface ClaimOptions {
    event: H3Event
    db: ReturnType<typeof useDB>
    scope: string
    route: string
    body: unknown
    resourceId?: string
}

const makeClaim = (
    id: string,
    key: string,
    resourceId: string | null,
    replay = false,
    response: unknown = null,
    statusCode: number | null = null,
): IdempotencyClaim => ({ id, key, resourceId, replay, response, statusCode })

export const claimIdempotencyRequest = async ({
    event,
    db,
    scope,
    route,
    body,
    resourceId,
}: ClaimOptions): Promise<IdempotencyClaim> => {
    const parsedKey = idempotencyKeySchema.safeParse(getHeader(event, 'Idempotency-Key'))
    if (!parsedKey.success)
        throw createError({
            statusCode: 400,
            statusMessage: 'Bad Request',
            message: 'A valid UUID Idempotency-Key header is required.',
        })

    const key = parsedKey.data
    const requestHash = await hashRequestBody(body)
    const findExisting = () =>
        db.query.idempotencyRequests.findFirst({
            where: { scope: { eq: scope }, route: { eq: route }, key: { eq: key } },
        })

    let existing = await findExisting()
    for (let attempt = 0; attempt < MAX_RECLAIM_ATTEMPTS; attempt += 1) {
        const now = new Date()
        const leaseExpiresAt = new Date(now.getTime() + IDEMPOTENCY_LEASE_MS)
        const expiresAt = new Date(now.getTime() + IDEMPOTENCY_RETENTION_MS)

        if (existing) {
            if (existing.expiresAt.getTime() <= now.getTime()) {
                await db
                    .delete(idempotencyRequests)
                    .where(
                        and(
                            eq(idempotencyRequests.id, existing.id),
                            lte(idempotencyRequests.expiresAt, now),
                        ),
                    )
                existing = await findExisting()
                continue
            }
            if (existing.requestHash !== requestHash)
                conflict(
                    event,
                    'The Idempotency-Key was already used with a different request body.',
                )
            if (existing.status === 'completed')
                return makeClaim(
                    existing.id,
                    key,
                    existing.resourceId,
                    true,
                    existing.response,
                    existing.statusCode,
                )
            if (existing.leaseExpiresAt.getTime() > now.getTime())
                conflict(
                    event,
                    'An identical request is still being processed.',
                    Math.max(
                        1,
                        Math.ceil((existing.leaseExpiresAt.getTime() - now.getTime()) / 1000),
                    ),
                )

            const [reclaimed] = await db
                .update(idempotencyRequests)
                .set({
                    updatedAt: now,
                    leaseExpiresAt,
                    expiresAt,
                    resourceId: existing.resourceId ?? resourceId,
                })
                .where(
                    and(
                        eq(idempotencyRequests.id, existing.id),
                        eq(idempotencyRequests.status, 'pending'),
                        lte(idempotencyRequests.leaseExpiresAt, now),
                    ),
                )
                .returning({ id: idempotencyRequests.id })
            if (reclaimed)
                return makeClaim(existing.id, key, existing.resourceId ?? resourceId ?? null)
            existing = await findExisting()
            continue
        }

        const id = crypto.randomUUID()
        const [created] = await db
            .insert(idempotencyRequests)
            .values({ id, scope, route, key, requestHash, resourceId, leaseExpiresAt, expiresAt })
            .onConflictDoNothing({
                target: [
                    idempotencyRequests.scope,
                    idempotencyRequests.route,
                    idempotencyRequests.key,
                ],
            })
            .returning({ id: idempotencyRequests.id })
        if (created) return makeClaim(id, key, resourceId ?? null)
        existing = await findExisting()
    }
    conflict(event, 'Could not claim idempotency request. Please retry.')
    throw new Error('Unreachable')
}

export const releaseIdempotencyRequest = async (
    db: ReturnType<typeof useDB>,
    claim: IdempotencyClaim,
) => {
    await db
        .delete(idempotencyRequests)
        .where(and(eq(idempotencyRequests.id, claim.id), eq(idempotencyRequests.status, 'pending')))
}

export const completeIdempotencyRequest = (
    db: ReturnType<typeof useDB>,
    claim: IdempotencyClaim,
    response: unknown,
    statusCode = 200,
) =>
    db
        .update(idempotencyRequests)
        .set({
            updatedAt: new Date(),
            status: 'completed',
            resourceId: claim.resourceId,
            response,
            statusCode,
            leaseExpiresAt: new Date(0),
        })
        .where(and(eq(idempotencyRequests.id, claim.id), eq(idempotencyRequests.status, 'pending')))
