import type {
    CatalogProvider,
    ExternalReference,
    ProviderAdmissionDefinition,
    ProviderAdmissionSignal,
    ProviderFetchResult,
    ProviderSnapshot,
} from '@avatio/core/catalog'
import {
    isGithubRepositoryId,
    matchGithubCatalogUrl,
} from '@avatio/nuxt/runtime/catalog/references'
import { z } from 'zod'

import {
    fetchProviderJson,
    type ProviderHttpClient,
    type ProviderHttpResponse,
    type ResolvePublisherSource,
} from './http'

const githubRepoSchema = z.object({
    repo: z.object({
        name: z.string().min(1).max(200),
        repo: z
            .string()
            .regex(/^[\w-]+\/[\w.-]+$/)
            .max(200),
        description: z.string().nullable().optional(),
        stars: z.number().int().min(0).optional().default(0),
        forks: z.number().int().min(0).optional().default(0),
    }),
})

const githubContributorsSchema = z.object({
    contributors: z
        .array(
            z.object({
                username: z.string().min(1).max(100),
                contributions: z.number().min(0),
            }),
        )
        .optional()
        .default([]),
})

const githubReleaseSchema = z.object({
    release: z.object({
        tag: z.string().min(1).max(128),
    }),
})

const githubReadmeSchema = z.object({
    markdown: z.string(),
})

const MAX_DESCRIPTION_CHARS = 2_000
const MAX_README_CHARS = 16_384
const MAX_CONTRIBUTORS = 20

export const GITHUB_ADMISSION_DEFINITION = {
    match: 'any',
    defaultDecision: 'allow',
    facets: [
        { key: 'owner', discovery: 'observed' },
        { key: 'repository', discovery: 'observed' },
    ],
} as const satisfies ProviderAdmissionDefinition

export interface GithubProviderOptions {
    http: ProviderHttpClient
    apiBaseUrl?: string
    resolvePublisherSource: ResolvePublisherSource
}

const optionalData = <T>(result: PromiseSettledResult<ProviderHttpResponse<T>>) =>
    result.status === 'fulfilled' && result.value.ok ? result.value.data : null

export class GithubCatalogProvider implements CatalogProvider {
    readonly key = 'github'
    readonly admission = GITHUB_ADMISSION_DEFINITION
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
        const fetched = await fetchProviderJson<unknown>(this.options.http, repositoryUrl)
        if (!fetched.ok) return fetched.failure
        const parsedRepo = githubRepoSchema.safeParse(fetched.data)
        if (!parsedRepo.success)
            return { status: 'transient_error', errorKind: 'provider-invalid-success-response' }

        const repository = parsedRepo.data.repo
        const normalizedRepo = repository.repo.toLowerCase()
        const owner = normalizedRepo.split('/')[0]
        if (!owner)
            return { status: 'transient_error', errorKind: 'provider-invalid-success-response' }

        const [contributorsResult, releaseResult, readmeResult] = await Promise.allSettled([
            this.options.http.get<unknown>(`${repositoryUrl}/contributors`),
            this.options.http.get<unknown>(`${repositoryUrl}/releases/latest`),
            this.options.http.get<unknown>(`${repositoryUrl}/readme`),
        ])
        const parsedContributors = githubContributorsSchema.safeParse(
            optionalData(contributorsResult),
        )
        const parsedRelease = githubReleaseSchema.safeParse(optionalData(releaseResult))
        const parsedReadme = githubReadmeSchema.safeParse(optionalData(readmeResult))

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
                    externalId: normalizedRepo,
                    canonicalUrl: `https://github.com/${normalizedRepo}`,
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
                    description: (repository.description || '').slice(0, MAX_DESCRIPTION_CHARS),
                    forks: repository.forks,
                    version: parsedRelease.success ? parsedRelease.data.release.tag : undefined,
                    readme: parsedReadme.success
                        ? parsedReadme.data.markdown.slice(0, MAX_README_CHARS)
                        : '',
                    contributors: parsedContributors.success
                        ? parsedContributors.data.contributors
                              .toSorted((left, right) => right.contributions - left.contributions)
                              .slice(0, MAX_CONTRIBUTORS)
                              .map(({ username, contributions }) => ({
                                  name: username,
                                  contributions,
                              }))
                        : [],
                },
                publisherSourceId,
            },
        }
    }

    getAdmissionSignals(snapshot: ProviderSnapshot): ProviderAdmissionSignal[] {
        const repoId = snapshot.reference.externalId.toLowerCase()
        const owner = repoId.split('/')[0]
        const signals: ProviderAdmissionSignal[] = []
        if (owner) signals.push({ facetKey: 'owner', valueKey: owner, label: owner })
        if (repoId) signals.push({ facetKey: 'repository', valueKey: repoId, label: repoId })
        return signals
    }

    normalizeAdmissionValue(facetKey: string, value: string): ProviderAdmissionSignal | null {
        const trimmed = value.trim().toLowerCase()
        if (!trimmed || (facetKey !== 'owner' && facetKey !== 'repository')) return null
        return { facetKey, valueKey: trimmed, label: trimmed }
    }
}
