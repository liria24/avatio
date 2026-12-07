import type { CatalogProvider, ExternalReference, ProviderFetchResult } from '@avatio/core/catalog'
import {
    isGithubRepositoryId,
    matchGithubCatalogUrl,
} from '@avatio/nuxt/runtime/catalog/references'

import {
    fetchProviderJson,
    type ProviderHttpClient,
    type ProviderHttpResponse,
    type ResolvePublisherSource,
} from './http'

interface GithubRepoResponse {
    repo: { name: string; repo: string; description: string; stars: number; forks: number }
}

export interface GithubProviderOptions {
    http: ProviderHttpClient
    apiBaseUrl?: string
    resolvePublisherSource: ResolvePublisherSource
}

const optionalData = <T>(result: PromiseSettledResult<ProviderHttpResponse<T>>) =>
    result.status === 'fulfilled' && result.value.ok ? result.value.data : null

export class GithubCatalogProvider implements CatalogProvider {
    readonly key = 'github'
    readonly #apiBaseUrl: string

    constructor(private readonly options: GithubProviderOptions) {
        this.#apiBaseUrl = options.apiBaseUrl ?? 'https://ungh.cc/'
    }

    matchUrl(url: URL): ExternalReference | null {
        return matchGithubCatalogUrl(url)
    }

    async fetch(reference: ExternalReference): Promise<ProviderFetchResult> {
        if (reference.providerKey !== this.key || !isGithubRepositoryId(reference.externalId))
            return { status: 'transient_error', errorKind: 'provider-reference-mismatch' }

        const canonical = URL.canParse(reference.canonicalUrl)
            ? this.matchUrl(new URL(reference.canonicalUrl))
            : null
        if (!canonical)
            return { status: 'transient_error', errorKind: 'provider-reference-mismatch' }

        const repositoryUrl = new URL(`repos/${canonical.externalId}`, this.#apiBaseUrl).href
        const fetched = await fetchProviderJson<GithubRepoResponse>(
            this.options.http,
            repositoryUrl,
        )
        if (!fetched.ok) return fetched.failure
        const repository = fetched.data.repo
        const owner = repository?.repo.split('/')[0]
        if (!repository || !owner)
            return { status: 'transient_error', errorKind: 'provider-invalid-success-response' }

        const [contributorsResult, releaseResult, readmeResult] = await Promise.allSettled([
            this.options.http.get<{ contributors: { username: string; contributions: number }[] }>(
                `${repositoryUrl}/contributors`,
            ),
            this.options.http.get<{ release: { tag: string } }>(`${repositoryUrl}/releases/latest`),
            this.options.http.get<{ markdown: string }>(`${repositoryUrl}/readme`),
        ])
        const contributors = optionalData(contributorsResult)
        const release = optionalData(releaseResult)
        const readme = optionalData(readmeResult)

        const publisherSourceId = await this.options.resolvePublisherSource({
            providerKey: this.key,
            externalId: owner,
            canonicalUrl: `https://github.com/${owner}`,
            name: owner,
            image: `https://github.com/${owner}.png`,
            providerVerified: false,
            metadata: {},
        })

        return {
            status: 'available',
            snapshot: {
                reference: {
                    providerKey: this.key,
                    externalId: repository.repo,
                    canonicalUrl: `https://github.com/${repository.repo}`,
                },
                name: repository.name,
                image: null,
                price: null,
                popularityCount: repository.stars,
                nsfw: false,
                category: {
                    rawKey: 'github-repository',
                    rawLabel: 'GitHub repository',
                    mappedCategory: null,
                },
                metadata: {
                    description: repository.description || '',
                    forks: repository.forks,
                    version: release?.release.tag,
                    readme: readme?.markdown || '',
                    contributors:
                        contributors?.contributors
                            .toSorted((left, right) => right.contributions - left.contributions)
                            .map(({ username, contributions }) => ({
                                name: username,
                                contributions,
                            })) ?? [],
                },
                publisherSourceId,
            },
        }
    }
}
