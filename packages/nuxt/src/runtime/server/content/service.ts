import { legalDocuments, legalVersionSchema, type LegalDocumentMetadata } from '@avatio/core/legal'
import { comarkContent, type CacheOptions, type ContentOptions, type Source } from 'comark-content'
import toc, { type Toc } from 'comark/plugins/toc'
import { z } from 'zod'

import type { AvatioContentPage, ContentSourceMetadata } from '../../content'

const safeSeoImageSchema = z
    .string()
    .max(2048)
    .refine((value) => {
        if (value.startsWith('/') && !value.startsWith('//')) return true
        try {
            const parsed = new URL(value)
            return parsed.protocol === 'http:' || parsed.protocol === 'https:'
        } catch {
            return false
        }
    }, 'ogImage must be a relative path or http/https URL.')

const contentSeoSchema = z
    .object({
        title: z.string().max(200).optional(),
        description: z.string().max(500).optional(),
        ogTitle: z.string().max(200).optional(),
        ogDescription: z.string().max(500).optional(),
        ogImage: safeSeoImageSchema.optional(),
    })
    .strict()

const faqSchemaOrgSchema = z
    .object({
        type: z.literal('FaqPage'),
        mainEntity: z
            .array(
                z
                    .object({
                        '@type': z.literal('Question'),
                        name: z.string().min(1).max(500),
                        acceptedAnswer: z
                            .object({
                                '@type': z.literal('Answer'),
                                text: z.string().min(1).max(10_000),
                            })
                            .strict(),
                    })
                    .strict(),
            )
            .max(100),
    })
    .strict()

export const contentFrontmatterSchema = z.object({
    title: z.string().min(1).max(200),
    description: z.string().max(500).optional(),
    image: safeSeoImageSchema.optional(),
    updatedAt: z.iso.date().optional(),
    effectiveDate: z.iso.date().optional(),
    version: z.string().min(1).max(64).optional(),
    schemaOrg: faqSchemaOrgSchema.optional(),
    robots: z
        .union([
            z.boolean(),
            z.enum(['index, follow', 'noindex, nofollow', 'noindex, follow', 'index, nofollow']),
        ])
        .optional(),
    seo: contentSeoSchema.optional(),
})

const provenanceSchema = z.object({
    path: z.string(),
    sourceRevision: z.string().min(1),
    sourceCommit: z.string().optional(),
    sourceUrl: z.url().optional(),
    historyUrl: z.url().optional(),
})

export interface AvatioContentOptions {
    source: Source
    sourceMetadata: (
        key: string,
    ) =>
        | Omit<ContentSourceMetadata, 'sourceRevision'>
        | Promise<Omit<ContentSourceMetadata, 'sourceRevision'>>
    locales: readonly string[]
    fallbackLocale: string
    cache?: CacheOptions | false
    logger?: ContentOptions['logger']
}

export const createAvatioContentService = (options: AvatioContentOptions) => {
    const revisions = new Map<string, ContentSourceMetadata>()
    const content = comarkContent({
        source: {
            ...options.source,
            async getItem(key) {
                const raw = await options.source.getItem(key)
                const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
                revisions.set(key, {
                    ...(await options.sourceMetadata(key)),
                    sourceRevision: `sha256:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`,
                })
                return raw
            },
        },
        cache: options.cache,
        markdown: { plugins: [toc({ depth: 3, searchDepth: 3 })] },
        logger: options.logger ?? false,
        onError: 'throw',
    })
    content.hooks.hook('file:parsed', ({ file }) => {
        if (!file) return
        file.data = contentFrontmatterSchema.parse(file.data)
        if (legalDocuments.some((slug) => file.path.endsWith(`/${slug}`)))
            legalVersionSchema.parse(file.data)
        const key = file.meta.key.slice(file.meta.source.length + 1)
        const source = revisions.get(key)
        if (source) {
            file.meta.provenance = source
            return
        }
        const indexed = content.stat(file.path)
        if (!indexed || !file.meta.hash || indexed.meta.hash !== file.meta.hash) return
        const indexedProvenance = provenanceSchema.safeParse(indexed.meta.provenance)
        if (indexedProvenance.success) file.meta.provenance = indexedProvenance.data
    })

    const resolveMetadata = async (slug: string, locale: string) => {
        if (!options.locales.includes(locale)) throw new Error('Unsupported content locale.')
        await content.init()
        return (
            content.stat(`/${locale}/${slug}`) ??
            content.stat(`/${options.fallbackLocale}/${slug}`) ??
            null
        )
    }

    return {
        async getPage(slug: string, requestedLocale: string): Promise<AvatioContentPage | null> {
            const metadata = await resolveMetadata(slug, requestedLocale)
            if (!metadata) return null
            let file = await content.get(metadata.path)
            if (!file) return null
            const fileProvenance = provenanceSchema.safeParse(file.meta.provenance)
            if (file.meta.hash !== metadata.meta.hash) {
                const key = file.meta.key.slice(file.meta.source.length + 1)
                if (
                    !fileProvenance.success ||
                    fileProvenance.data.sourceRevision !== revisions.get(key)?.sourceRevision
                ) {
                    file = await content.get(metadata.path, { fresh: true })
                    if (!file) return null
                }
                if (file.meta.hash !== metadata.meta.hash) {
                    Object.assign(metadata, { data: file.data, meta: file.meta })
                    await content.cache.set('manifest', await content.manifest())
                }
            } else if (!fileProvenance.success) {
                const indexedProvenance = provenanceSchema.safeParse(metadata.meta.provenance)
                if (indexedProvenance.success)
                    file = { ...file, meta: { ...file.meta, provenance: indexedProvenance.data } }
                else {
                    file = await content.get(metadata.path, { fresh: true })
                    if (!file) return null
                }
            }
            const frontmatter = contentFrontmatterSchema.parse(file.data)
            const locale = file.path.split('/')[1] ?? options.fallbackLocale
            return {
                locale,
                slug,
                requestedLocale,
                isFallback: locale !== requestedLocale,
                frontmatter,
                document: { nodes: file.nodes, frontmatter, meta: file.meta },
                toc: (file.meta.toc as Toc | undefined)?.links ?? [],
                source: provenanceSchema.parse(file.meta.provenance),
            }
        },
        getLegalDocuments(locale: string): Promise<LegalDocumentMetadata[]> {
            return Promise.all(
                legalDocuments.map(async (document) => {
                    const [metadata, canonical] = await Promise.all([
                        resolveMetadata(document, locale),
                        resolveMetadata(document, options.fallbackLocale),
                    ])
                    if (!metadata || !canonical)
                        throw new Error(`Legal document unavailable: ${document}`)
                    const version = legalVersionSchema.parse(metadata.data)
                    const canonicalVersion = legalVersionSchema.parse(canonical.data)
                    if (
                        version.version !== canonicalVersion.version ||
                        version.effectiveDate !== canonicalVersion.effectiveDate
                    )
                        throw new Error(`Legal translation version differs: ${document}`)
                    const source = provenanceSchema.parse(metadata.meta.provenance)
                    return {
                        document,
                        ...version,
                        locale: metadata.path.split('/')[1] ?? options.fallbackLocale,
                        sourceRevision: source.sourceRevision,
                        sourceCommit: source.sourceCommit,
                    }
                }),
            )
        },
    }
}
