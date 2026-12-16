import type { ExternalReference } from '@avatio/core/catalog'

export type CatalogReferenceMatcher = (url: URL) => ExternalReference | null

const isBoothHostname = (hostname: string) =>
    hostname === 'booth.pm' || hostname.endsWith('.booth.pm')

export const matchBoothCatalogUrl: CatalogReferenceMatcher = (url) => {
    if (!isBoothHostname(url.hostname.toLowerCase())) return null

    const match = url.pathname.match(/^\/(?:[a-z]{2}\/)?items?\/(\d+)(?:\/)?$/i)
    const rawId = match?.[1]
    if (!rawId) return null
    const numericId = Number(rawId)
    if (!Number.isSafeInteger(numericId) || numericId <= 0) return null
    const externalId = String(numericId)

    return {
        providerKey: 'booth',
        externalId,
        canonicalUrl: `https://booth.pm/items/${externalId}`,
    }
}

const githubRepositoryPattern = /^[\w-]+\/[\w.-]+$/

export const isGithubRepositoryId = (value: string) => githubRepositoryPattern.test(value)

export const matchGithubCatalogUrl: CatalogReferenceMatcher = (url) => {
    if (url.hostname.toLowerCase() !== 'github.com') return null

    const rawId = url.pathname.match(/^\/+([\w-]+\/[\w.-]+)\/*$/)?.[1]
    if (!rawId) return null
    const externalId = rawId.toLowerCase()

    return {
        providerKey: 'github',
        externalId,
        canonicalUrl: `https://github.com/${externalId}`,
    }
}

const catalogReferenceMatchers: readonly CatalogReferenceMatcher[] = [
    matchBoothCatalogUrl,
    matchGithubCatalogUrl,
]

const toUrl = (input: string | URL): URL | null => {
    if (input instanceof URL) return input

    try {
        return new URL(input)
    } catch {
        return null
    }
}

export const matchCatalogUrl = (input: string | URL): ExternalReference | null => {
    const url = toUrl(input)
    if (!url) return null

    for (const matcher of catalogReferenceMatchers) {
        const reference = matcher(url)
        if (reference) return reference
    }

    return null
}

/** Accept the same provider references used in the item search field. */
export const matchCatalogReference = (input: string): ExternalReference | null => {
    const reference = input.trim()
    if (/^\d+$/.test(reference)) return matchCatalogUrl(`https://booth.pm/items/${reference}`)
    if (isGithubRepositoryId(reference)) return matchCatalogUrl(`https://github.com/${reference}`)
    return matchCatalogUrl(reference)
}
