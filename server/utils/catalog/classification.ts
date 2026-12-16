import { JEV_CATALOG_CLASSIFIER_VERSION } from '@avatio/cloudflare'
import type {
    CatalogClassification,
    CatalogClassificationInput,
    CatalogRepository,
    ItemSource,
    ItemSourceSnapshot,
} from '@avatio/core'
import type { H3Event } from 'nitro/h3'

const CLASSIFICATION_CONFIDENCE = 0.85
const CLASSIFICATION_TIMEOUT_MS = 2_000
const CLASSIFICATION_LEASE_MS = 30_000
const CLASSIFICATION_RETRY_MS = 5 * 60_000
const log = logger('classifyCatalogSource')

const optionalText = (v: unknown, limit: number) =>
    typeof v === 'string' ? v.trim().slice(0, limit) || undefined : undefined

const classificationInput = (snapshot: ItemSourceSnapshot): CatalogClassificationInput => ({
    name: snapshot.name.trim().slice(0, 300),
    description: optionalText(snapshot.metadata.description, 4_000),
    readme: optionalText(snapshot.metadata.readme, 8_000),
    originalCategory: snapshot.category
        ? [snapshot.category.rawLabel, snapshot.category.rawKey, snapshot.category.mappedCategory]
              .filter(Boolean)
              .join(' / ')
        : undefined,
})

const hashInput = async (input: CatalogClassificationInput) => {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify(input)),
    )
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const matchesCurrentInput = (
    c: CatalogClassification,
    source: ItemSource,
    inputHash: string,
    requestedModel: string,
) =>
    c.sourceId === source.id &&
    c.sourceUpdatedAt.getTime() === source.updatedAt.getTime() &&
    c.inputHash === inputHash &&
    c.classifierVersion === JEV_CATALOG_CLASSIFIER_VERSION &&
    c.requestedModel === requestedModel

const waitForClassification = async (
    repository: CatalogRepository,
    source: ItemSource,
    inputHash: string,
    requestedModel: string,
) => {
    const deadline = Date.now() + CLASSIFICATION_TIMEOUT_MS
    let delayMs = 100
    while (Date.now() < deadline) {
        await new Promise((r) =>
            setTimeout(r, Math.min(delayMs, Math.max(0, deadline - Date.now()))),
        )
        delayMs = Math.min(delayMs * 2, 400)
        const current = await repository.findClassification(source.itemId)
        if (
            !current ||
            !matchesCurrentInput(current, source, inputHash, requestedModel) ||
            current.status !== 'processing'
        )
            return
    }
}

export const classifyCatalogSource = async (
    event: H3Event,
    repository: CatalogRepository,
    source: ItemSource,
) => {
    if (!source.snapshot) return
    const configured = getCatalogItemClassifier(event)
    if (!configured) return
    const item = await repository.findItem(source.itemId)
    if (!item || (item.categoryOverrideOrigin && item.categoryOverrideOrigin !== 'ai')) return

    const input = classificationInput(source.snapshot)
    const inputHash = await hashInput(input)
    const now = new Date()
    const current = await repository.findClassification(source.itemId)
    if (current && matchesCurrentInput(current, source, inputHash, configured.model)) {
        if (current.status === 'resolved' || current.status === 'uncertain') return
        if (current.status === 'error' && current.retryAt && current.retryAt > now) return
        if (current.status === 'processing' && current.leaseUntil && current.leaseUntil > now)
            return waitForClassification(repository, source, inputHash, configured.model)
    }

    const lease = await repository.claimClassification({
        itemId: source.itemId,
        sourceId: source.id,
        sourceUpdatedAt: source.updatedAt,
        inputHash,
        classifierVersion: JEV_CATALOG_CLASSIFIER_VERSION,
        requestedModel: configured.model,
        now,
        leaseUntil: new Date(now.getTime() + CLASSIFICATION_LEASE_MS),
    })
    if (!lease) return waitForClassification(repository, source, inputHash, configured.model)

    try {
        const result = await configured.classifier.classify(input, {
            signal: AbortSignal.timeout(CLASSIFICATION_TIMEOUT_MS),
        })
        const accepted =
            result.category !== 'unknown' && result.confidence >= CLASSIFICATION_CONFIDENCE
        await repository.completeClassification({
            lease,
            responseModel: result.model,
            category: result.category,
            confidence: result.confidence,
            probabilities: result.probabilities,
            accepted,
            completedAt: new Date(),
        })
        if (accepted)
            await invalidateCacheResources(
                event,
                { items: [source.itemId], collections: [EDGE_CACHE_TAGS.items] },
                'catalog classification',
            )
    } catch (error) {
        const failedAt = new Date()
        const errorKind =
            error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)
                ? 'timeout'
                : 'inference'
        await repository
            .failClassification({
                lease,
                errorKind,
                retryAt: new Date(failedAt.getTime() + CLASSIFICATION_RETRY_MS),
                failedAt,
            })
            .catch((f: unknown) =>
                log.warn('Could not record catalog classification failure', {
                    sourceId: source.id,
                    error: String(f),
                }),
            )
        log.warn('Catalog classification failed', { sourceId: source.id, error: String(error) })
    }
}
