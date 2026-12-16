import type {
    CatalogProvider,
    ExternalReference,
    ItemCategory,
    ProviderAdmissionDefinition,
    ProviderAdmissionSignal,
    ProviderFetchResult,
    ProviderSnapshot,
} from '@avatio/core/catalog'
import { matchBoothCatalogUrl } from '@avatio/nuxt/runtime/catalog/references'
import { z } from 'zod'

import { fetchProviderJson, type ProviderHttpClient, type ResolvePublisherSource } from './http'

const isSafeHttpUrl = (value: string): boolean => {
    try {
        const parsed = new URL(value)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
        return false
    }
}

const safeHttpUrl = (value: string | null | undefined): string | null =>
    value && isSafeHttpUrl(value) ? value : null

export const boothResponseSchema = z.object({
    id: z.union([z.string().regex(/^\d+$/), z.number().int().positive()]),
    url: z.string().optional().default(''),
    name: z.string().min(1).max(300),
    description: z.string().nullable().optional().default(null),
    price: z.string().max(100).optional().default(''),
    wish_lists_count: z.coerce.number().int().min(0).optional().default(0),
    is_adult: z.boolean().optional().default(false),
    category: z.object({ id: z.coerce.number().int(), name: z.string().max(200) }),
    images: z
        .array(z.object({ original: z.string() }))
        .max(50)
        .nullish()
        .transform((v) => v ?? []),
    shop: z.object({
        subdomain: z.string().min(1).max(100),
        name: z.string().min(1).max(200),
        thumbnail_url: z.string().nullable().optional().default(''),
        url: z.string().nullable().optional().default(''),
        verified: z.boolean().optional().default(false),
    }),
    tags: z
        .array(
            z.object({
                name: z.string().max(100),
                url: z.string().max(500).optional().default(''),
            }),
        )
        .max(100)
        .nullish()
        .transform((v) => v ?? []),
    variations: z
        .array(z.object({ status: z.string().max(100) }))
        .max(200)
        .nullish()
        .transform((v) => v ?? []),
})

export type BoothResponse = z.infer<typeof boothResponseSchema>

export interface BoothProviderOptions {
    proxyBaseUrl?: string
    categoryMap: Readonly<Record<string, ItemCategory>>
    http: ProviderHttpClient
    resolvePublisherSource: ResolvePublisherSource
}

export const BOOTH_ADMISSION_DEFINITION = {
    match: 'any',
    facets: [
        { key: 'category', discovery: 'observed' },
        { key: 'tag', discovery: 'configured-only' },
    ],
} as const satisfies ProviderAdmissionDefinition

export const getBoothItemUrl = (externalId: string, proxyBaseUrl?: string) => {
    const encodedId = encodeURIComponent(externalId)
    if (!proxyBaseUrl) return `https://booth.pm/ja/items/${encodedId}.json`
    return new URL(encodedId, proxyBaseUrl.endsWith('/') ? proxyBaseUrl : `${proxyBaseUrl}/`).href
}

export class BoothCatalogProvider implements CatalogProvider {
    readonly key = 'booth'
    readonly admission = BOOTH_ADMISSION_DEFINITION

    constructor(private readonly options: BoothProviderOptions) {}

    matchUrl(url: URL): ExternalReference | null {
        return matchBoothCatalogUrl(url)
    }

    async fetch(reference: ExternalReference): Promise<ProviderFetchResult> {
        if (reference.providerKey !== this.key)
            return { status: 'transient_error', errorKind: 'provider-reference-mismatch' }

        const fetched = await fetchProviderJson<unknown>(
            this.options.http,
            getBoothItemUrl(reference.externalId, this.options.proxyBaseUrl),
        )
        if (!fetched.ok) return fetched.failure
        const parsed = boothResponseSchema.safeParse(fetched.data)
        if (!parsed.success)
            return { status: 'transient_error', errorKind: 'provider-invalid-success-response' }
        const item = parsed.data
        const normalizedId = String(Number(item.id))

        const rawCategoryKey = String(item.category.id)
        const subdomain = item.shop.subdomain.toLowerCase()
        const shopUrl = safeHttpUrl(item.shop.url) ?? `https://${subdomain}.booth.pm/`
        const publisherSourceId = await this.options.resolvePublisherSource({
            providerKey: this.key,
            externalId: subdomain,
            canonicalUrl: shopUrl,
            name: item.shop.name,
            image: safeHttpUrl(item.shop.thumbnail_url),
            providerVerified: Boolean(item.shop.verified),
            metadata: {},
        })

        return {
            status: 'available',
            snapshot: {
                reference: {
                    providerKey: this.key,
                    externalId: normalizedId,
                    canonicalUrl: `https://booth.pm/items/${normalizedId}`,
                },
                name: item.name,
                image: safeHttpUrl(item.images[0]?.original),
                price: item.variations.some(({ status }) => status === 'free_download')
                    ? 'FREE'
                    : item.price,
                popularityCount: Number(item.wish_lists_count) || 0,
                nsfw: Boolean(item.is_adult),
                category: {
                    rawKey: rawCategoryKey,
                    rawLabel: item.category.name,
                    mappedCategory: this.options.categoryMap[rawCategoryKey] ?? null,
                },
                metadata: {
                    description: item.description ? item.description.slice(0, 10_000) : null,
                    tags: item.tags,
                },
                publisherSourceId,
            },
        }
    }

    getAdmissionSignals(snapshot: ProviderSnapshot): ProviderAdmissionSignal[] {
        const category = snapshot.category
        const tags = Array.isArray(snapshot.metadata.tags) ? snapshot.metadata.tags : []
        return [
            ...(category
                ? [
                      {
                          facetKey: 'category',
                          valueKey: category.rawKey,
                          label: category.rawLabel ?? category.rawKey,
                      },
                  ]
                : []),
            ...tags.flatMap((tag) => {
                if (!tag || typeof tag !== 'object' || !('name' in tag)) return []
                const signal = this.normalizeAdmissionValue('tag', String(tag.name))
                return signal ? [signal] : []
            }),
        ]
    }

    normalizeAdmissionValue(facetKey: string, value: string): ProviderAdmissionSignal | null {
        const label = value.trim().normalize('NFKC')
        if (facetKey !== 'tag' || !label) return null
        return { facetKey, valueKey: label.toLocaleLowerCase('en-US'), label }
    }
}
