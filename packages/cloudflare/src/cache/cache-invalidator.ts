import type { CacheInvalidationInput, CacheInvalidator } from '@avatio/core'
import type { CacheContext } from '@cloudflare/workers-types'

const MAX_CLOUDFLARE_PURGE_TAGS_PER_CALL = 25

const resourceTags = (prefix: string, ids?: readonly string[]) =>
    ids?.map((id) => `${prefix}:${id}`) ?? []

export const toCloudflareCacheTags = (input: CacheInvalidationInput) => [
    ...resourceTags('item', input.items),
    ...resourceTags('setup', input.setups),
    ...resourceTags('user', input.users),
    ...(input.collections ?? []),
]

export class CloudflareCacheInvalidator implements CacheInvalidator {
    constructor(private readonly cache?: CacheContext) {}

    async invalidate(input: CacheInvalidationInput): Promise<void> {
        const tags = [...new Set(toCloudflareCacheTags(input))]
        if (!this.cache || !tags.length) return

        const ordered =
            tags.length <= MAX_CLOUDFLARE_PURGE_TAGS_PER_CALL
                ? tags
                : [...new Set([...(input.collections ?? []), ...tags])]
        const errors: string[] = []

        for (let i = 0; i < ordered.length; i += MAX_CLOUDFLARE_PURGE_TAGS_PER_CALL) {
            const chunk = ordered.slice(i, i + MAX_CLOUDFLARE_PURGE_TAGS_PER_CALL)
            const result = await this.cache.purge({ tags: chunk })
            if (!result.success) errors.push(...result.errors.map((error) => error.message))
        }
        if (errors.length) throw new Error(`Cloudflare cache purge failed: ${errors.join(', ')}`)
    }
}
