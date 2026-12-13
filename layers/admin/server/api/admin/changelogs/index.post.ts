import { changelogAuthors, changelogI18ns, changelogs } from '@@/database/schema'
import type { BatchItem } from 'drizzle-orm/batch'
import { createInsertSchema } from 'drizzle-orm/zod'
import { z } from 'zod'

const log = logger('/api/admin/changelogs:POST')
const UNSAFE_MARKDOWN_LINK_RE =
    /(?:\]\(\s*|\]\s*:\s*|(?:href|src)\s*=\s*["']?\s*)(?:javascript|vbscript|data|file)\s*:/i
const hasUnsafeMarkdownLinks = (value?: string | null) =>
    typeof value === 'string' && UNSAFE_MARKDOWN_LINK_RE.test(value)

const body = createInsertSchema(changelogI18ns)
    .pick({ title: true, markdown: true })
    .extend({
        slug: z.string().optional(),
        authors: z.string().array().optional(),
        i18n: createInsertSchema(changelogI18ns).array().optional(),
    })

export default promiseEventHandler(async ({ event, db }) => {
    const session = await requireAdminSession(event)
    const { slug, title, markdown, authors, i18n } = await validateBody(body, { sanitize: true })
    if (
        hasUnsafeMarkdownLinks(markdown) ||
        i18n?.some(
            (item) => hasUnsafeMarkdownLinks(item.markdown) || hasUnsafeMarkdownLinks(item.html),
        )
    )
        throw serverError.badRequest({ responseMessage: 'Unsafe link scheme in markdown.' })
    const idempotency = await claimIdempotencyRequest({
        event,
        db,
        scope: `user:${session.user.id}`,
        route: '/api/admin/changelogs',
        body: { slug, title, markdown, authors, i18n },
    })
    if (idempotency.replay) return idempotency.response

    try {
        const exists = await db.query.changelogs.findMany({ columns: { slug: true } })
        let finalSlug = slug || ''
        if (!finalSlug) {
            if (import.meta.dev) finalSlug = idempotency.id
            else {
                finalSlug = await useAiCapabilities(event).changelogSlugGenerator.generate({
                    title,
                    reservedSlugs: exists.map((e) => e.slug),
                })
                if (exists.some((e) => e.slug === finalSlug))
                    throw serverError.internalServerError({
                        responseMessage:
                            'AI generated a duplicate changelog slug. Provide one manually.',
                    })
            }
        }

        idempotency.resourceId = finalSlug
        let translations: (typeof changelogI18ns.$inferInsert)[] = []
        if (!i18n?.length && !import.meta.dev) {
            try {
                const translated = sanitizeObject(
                    await useAiCapabilities(event).changelogTranslator.translate({
                        title,
                        content: markdown,
                        sourceLocale: 'Japanese',
                        targetLocale: 'English',
                    }),
                )
                translations = [
                    {
                        changelogSlug: finalSlug,
                        locale: 'en',
                        title: translated.title,
                        markdown: translated.content,
                        aiGenerated: true,
                    },
                ]
            } catch (error) {
                log.error('Failed to generate English translation:', error)
                throw serverError.internalServerError({
                    responseMessage: 'Failed to generate changelog translations.',
                })
            }
        } else if (i18n?.length) {
            translations = i18n.map((t) => ({
                changelogSlug: finalSlug,
                locale: t.locale,
                title: t.title,
                markdown: t.markdown,
                html: t.html,
                aiGenerated: t.aiGenerated ?? false,
            }))
        }

        const queries: BatchItem<'sqlite'>[] = [
            db
                .insert(changelogs)
                .values({ slug: finalSlug, title, markdown, idempotencyRequestId: idempotency.id }),
            ...(authors?.length
                ? [
                      db
                          .insert(changelogAuthors)
                          .values(authors.map((userId) => ({ changelogSlug: finalSlug, userId }))),
                  ]
                : []),
            ...(translations.length ? [db.insert(changelogI18ns).values(translations)] : []),
            completeIdempotencyRequest(db, idempotency, { slug: finalSlug }),
        ]
        await executeAppBatch(db, queries)
        await createAuditLog(db, {
            userId: session.user.id,
            action: 'changelog_create',
            targetType: 'changelog',
            targetId: finalSlug,
            details: JSON.stringify({ title }),
        })
        await invalidateCacheResources(
            event,
            { collections: [EDGE_CACHE_TAGS.changelogs] },
            'changelog create',
        )
        return { slug: finalSlug }
    } catch (error) {
        await releaseIdempotencyRequest(db, idempotency).catch(() => undefined)
        throw error
    }
})
