export default authedSessionEventHandler(async ({ event, session, db }) => {
    await enforceRateLimit({
        binding: 'RATE_LIMIT_USER_ACTION',
        key: `setups:${session.user.id}`,
        event,
    })
    const input = await validateBody(setupsInsertSchema)
    const includeItemPoints = await canUseSetupItemPoints(event, session.user)
    if (!includeItemPoints && input.points.length) throw serverError.forbidden()

    const generatedSetupId = await generateNewSetupId(db)
    const idempotency = await claimIdempotencyRequest({
        event,
        db,
        scope: `user:${session.user.id}`,
        route: '/api/setups',
        body: input,
        resourceId: generatedSetupId,
    })
    if (idempotency.replay) {
        if (!idempotency.resourceId) throw serverError.internalServerError()
        const projection = await querySetupProjection(
            db,
            idempotency.resourceId,
            { userId: session.user.id, role: session.user.role },
            includeItemPoints,
        )
        if (!projection) throw serverError.internalServerError()
        return projection.setup
    }
    try {
        return await createSetup(
            { event, db, user: session.user, includeItemPoints },
            input,
            idempotency.resourceId ?? generatedSetupId,
            idempotency,
        )
    } catch (error) {
        await releaseIdempotencyRequest(db, idempotency).catch(() => undefined)
        throw error
    }
})
