import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

type QueueMessage = { body: unknown; ack: () => void; retry: () => void }
type QueueHandler = (payload: {
    batch: { queue: string; messages: QueueMessage[] }
    context: { cache: unknown }
}) => Promise<void>

const log = { error: vi.fn(), warn: vi.fn() }
const loadHandler = async () => {
    const { default: plugin } = await import('../../../server/plugins/itemRevalidationQueue')
    let handler!: QueueHandler
    void plugin({
        hooks: { hook: (_n: string, cb: QueueHandler) => ((handler = cb), () => {}) },
    } as never)
    return handler
}

beforeEach(() => {
    vi.stubGlobal('logger', () => log)
    vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin)
    log.error.mockReset()
    log.warn.mockReset()
})
afterEach(() => {
    vi.resetModules()
    vi.unstubAllGlobals()
})

describe('item revalidation queue plugin', () => {
    it('acknowledges a stale fenced message and retries an unfenced retained message without fetching', async () => {
        const markSyncStarted = vi.fn(async () => null)
        const createCacheInvalidator = vi.fn(() => ({}))
        for (const [k, v] of Object.entries({
            getCatalogRepository: () => ({ markSyncStarted }),
            getCatalogProviderRegistry: async () => ({}),
            createCacheInvalidator,
        }))
            vi.stubGlobal(k, v)
        const handler = await loadHandler()
        const cache = {}
        const stale = {
            body: {
                version: 2,
                type: 'catalog.sync-source',
                sourceId: 'source',
                leaseToken: 'old',
            },
            ack: vi.fn(),
            retry: vi.fn(),
        }
        await handler({
            batch: { queue: 'item-revalidation', messages: [stale] },
            context: { cache },
        })
        expect(createCacheInvalidator).toHaveBeenCalledWith(cache)
        expect(markSyncStarted).toHaveBeenCalledWith('source', 'old', expect.any(Date))
        expect(stale.ack).toHaveBeenCalledOnce()
        expect(stale.retry).not.toHaveBeenCalled()

        const unfenced: QueueMessage = {
            body: {
                id: 'owner/repo',
                platform: 'github',
                reason: 'setup-detail',
                requestedAt: new Date().toISOString(),
            },
            ack: vi.fn(),
            retry: vi.fn(),
        }
        await handler({
            batch: { queue: 'item-revalidation-development', messages: [unfenced] },
            context: { cache: {} },
        })
        expect(unfenced.ack).not.toHaveBeenCalled()
        expect(unfenced.retry).toHaveBeenCalledOnce()
        expect(log.error).toHaveBeenCalledOnce()
    })
})
