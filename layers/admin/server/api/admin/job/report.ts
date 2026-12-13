export default promiseEventHandler(async ({ event }) => {
    const session = await requireAdminJobRequest(event)
    const { result } = await runTask('job:report', {
        payload: { actorUserId: session.user.id },
    })
    return result
})
