import type { MarkdownDocument } from 'comark'

export interface ContentFrontmatterFaqQuestion {
    '@type': 'Question'
    name: string
    acceptedAnswer: {
        '@type': 'Answer'
        text: string
    }
}

export interface ContentFrontmatterFaqSchemaOrg {
    type: 'FaqPage'
    mainEntity: ContentFrontmatterFaqQuestion[]
}

export interface ContentFrontmatterSeo {
    title?: string
    description?: string
    ogTitle?: string
    ogDescription?: string
    ogImage?: string
}

export interface ContentFrontmatter {
    title: string
    description?: string
    image?: string
    updatedAt?: string
    effectiveDate?: string
    version?: string
    schemaOrg?: ContentFrontmatterFaqSchemaOrg
    robots?: string | boolean
    seo?: ContentFrontmatterSeo
}

export interface ContentTocLink {
    id: string
    text: string
    depth: number
    children?: ContentTocLink[]
}

export interface AvatioSourceContentPage {
    locale: string
    slug: string
    frontmatter: ContentFrontmatter
    document: MarkdownDocument<Record<string, unknown>, ContentFrontmatter>
    toc: ContentTocLink[]
    source: ContentSourceMetadata
}

export interface ContentSourceMetadata {
    path: string
    sourceRevision: string
    sourceCommit?: string
    sourceUrl?: string
    historyUrl?: string
}

export interface AvatioContentPage extends AvatioSourceContentPage {
    requestedLocale: string
    isFallback: boolean
}
