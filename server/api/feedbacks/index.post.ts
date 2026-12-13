import { feedbacks } from '@@/database/schema'

const body = feedbacksInsertSchema.pick({ comment: true, contextPath: true })

export default promiseEventHandler(async ({ event, db }) => {
    const fingerprint = await getFingerprint()
    await enforceRateLimit({ binding: 'RATE_LIMIT_USER_ACTION', key: `feedback:${fingerprint}` })
    const { comment, contextPath } = await validateBody(body, { sanitize: true })

    const idempotency = await claimIdempotencyRequest({
        event,
        db,
        scope: `fingerprint:${fingerprint}`,
        route: '/api/feedbacks',
        body: { comment, contextPath },
    })
    if (idempotency.replay) return idempotency.response

    try {
        await executeAppBatch(db, [
            db.insert(feedbacks).values({
                fingerprint,
                comment,
                contextPath,
                idempotencyRequestId: idempotency.id,
            }),
            completeIdempotencyRequest(db, idempotency, null),
        ])
    } catch (error) {
        await releaseIdempotencyRequest(db, idempotency).catch(() => undefined)
        throw error
    }
    logger('feedback').log(`Feedback created: ${fingerprint}`)
    return null
})
