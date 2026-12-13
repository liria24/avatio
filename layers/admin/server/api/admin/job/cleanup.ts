export default promiseEventHandler(async ({ event }) => {
    const session = await requireAdminJobRequest(event)
    const { dryRun: dryRunParam } = getQuery(event)
    const dryRun = dryRunParam === 'true' || dryRunParam === '1'

    const { result } = await runTask('job:cleanup', {
        payload: { dryRun, actorUserId: session.user.id },
    })
    return result
})
