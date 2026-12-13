export default defineTask({
    meta: {
        name: 'job:cleanup',
        description: 'Clean up unused images from R2 storage',
    },
    async run({ payload }) {
        const hasExplicitDryRun = payload?.dryRun !== undefined
        const dryRun = hasExplicitDryRun
            ? payload.dryRun === true || payload.dryRun === 'true' || payload.dryRun === '1'
            : !import.meta.dev && !getRuntimeStageConfig().features.cleanup
        const actorUserId = typeof payload?.actorUserId === 'string' ? payload.actorUserId : null
        const result = await runCleanupJob({ dryRun, actorUserId })
        return { result }
    },
})
