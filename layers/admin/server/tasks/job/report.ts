export default defineTask({
    meta: {
        name: 'job:report',
        description: 'Send daily report to bots',
    },
    async run({ payload }) {
        const actorUserId = typeof payload?.actorUserId === 'string' ? payload.actorUserId : null
        const result = await runReportJob({ actorUserId })
        return { result }
    },
})
