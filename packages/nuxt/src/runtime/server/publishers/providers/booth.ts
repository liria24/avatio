import type {
    PublisherVerificationProvider,
    ResolvedPublisherVerificationTarget,
} from '@avatio/core/publishers'
import { matchBoothCatalogUrl } from '@avatio/nuxt/runtime/catalog/references'

import { boothResponseSchema, getBoothItemUrl } from '../../catalog/providers/booth'
import type { ProviderHttpClient } from '../../catalog/providers/http'

const safeHttpUrl = (value: string | null | undefined): string | null => {
    if (!value) return null
    try {
        const parsed = new URL(value)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? value : null
    } catch {
        return null
    }
}

export interface BoothVerificationProviderOptions {
    proxyBaseUrl?: string
    http: ProviderHttpClient
}

export class BoothPublisherVerificationProvider implements PublisherVerificationProvider {
    readonly key = 'booth'

    constructor(private readonly options: BoothVerificationProviderOptions) {}

    async resolveTarget(url: URL): Promise<ResolvedPublisherVerificationTarget | null> {
        const reference = matchBoothCatalogUrl(url)
        if (!reference) return null

        const response = await this.options.http.get<unknown>(
            getBoothItemUrl(reference.externalId, this.options.proxyBaseUrl),
        )
        if (!response.ok || !response.data) throw new Error(`BOOTH returned ${response.status}.`)

        const parsed = boothResponseSchema.safeParse(response.data)
        if (!parsed.success) throw new Error('BOOTH returned an invalid response.')
        const item = parsed.data
        const normalizedId = String(Number(item.id))
        const subdomain = item.shop.subdomain.toLowerCase()
        const canonicalUrl = safeHttpUrl(item.shop.url) ?? `https://${subdomain}.booth.pm/`

        return {
            source: {
                providerKey: this.key,
                externalId: subdomain,
                canonicalUrl,
                name: item.shop.name,
                image: safeHttpUrl(item.shop.thumbnail_url),
                providerVerified: Boolean(item.shop.verified),
                metadata: {},
            },
            method: 'item-description',
            instruction: {
                type: 'item-description',
                url: `https://booth.pm/items/${normalizedId}`,
            },
            proof: item.description ? item.description.slice(0, 100_000) : null,
        }
    }

    async verify({ target, code }: Parameters<PublisherVerificationProvider['verify']>[0]) {
        return typeof target.proof === 'string' && target.proof.includes(code)
    }
}
