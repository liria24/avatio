import { describe, expect, it } from 'vite-plus/test'

import { chunkDiscordEmbeds } from '../../../layers/admin/server/utils/jobs/report'

describe('chunkDiscordEmbeds', () => {
    it('splits embeds by max 10 embeds, max 5500 chars, and caps at 5 messages', () => {
        const many = Array.from({ length: 23 }, (_, i) => ({
            description: `Feedback #${i}`,
            author: { name: 'fingerprint' },
        }))
        const batches = chunkDiscordEmbeds(many)
        expect(batches.map((b) => b.length)).toEqual([10, 10, 3])

        const heavy = Array.from({ length: 12 }, () => ({
            description: 'a'.repeat(1500),
            author: { name: 'author' },
        }))
        const heavyBatches = chunkDiscordEmbeds(heavy)
        expect(heavyBatches.length).toBe(4)
        for (const batch of heavyBatches) expect(batch.length).toBeLessThanOrEqual(3)

        const huge = Array.from({ length: 60 }, (_, i) => ({ description: `item-${i}` }))
        expect(chunkDiscordEmbeds(huge)).toHaveLength(5)
    })
})
