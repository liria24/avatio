import { index, snakeCase, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

import { idempotencyRequests, users } from './auth'
import { boolean, fk, identity, timestamps, uuid } from './columns'

export const locales = ['en', 'ja'] as const

export const changelogs = snakeCase.table(
    'changelogs',
    {
        slug: text().primaryKey(),
        ...timestamps(),
        title: text().notNull(),
        markdown: text().notNull(),
        html: text(),
        idempotencyRequestId: text()
            .unique()
            .references(() => idempotencyRequests.id, { onDelete: 'set null' }),
    },
    (table) => [index('changelogs_created_at_idx').on(table.createdAt)],
)

export const changelogI18ns = snakeCase.table(
    'changelog_i18ns',
    {
        id: uuid().primaryKey(),
        changelogSlug: text().notNull(),
        locale: text({ enum: locales }).notNull(),
        title: text().notNull(),
        markdown: text().notNull(),
        html: text(),
        aiGenerated: boolean().default(false).notNull(),
    },
    (table) => [
        index('changelog_i18ns_locale_index').on(table.locale),
        uniqueIndex('changelog_i18ns_slug_locale_uidx').on(table.changelogSlug, table.locale),
        fk('changelog_i18ns_changelog_slug_fkey', table.changelogSlug, changelogs.slug),
    ],
)

export const changelogAuthors = snakeCase.table(
    'changelog_authors',
    {
        id: identity(),
        changelogSlug: text().notNull(),
        userId: text().notNull(),
    },
    (table) => [
        index('changelog_authors_user_id_index').on(table.userId),
        uniqueIndex('changelog_authors_slug_user_uidx').on(table.changelogSlug, table.userId),
        fk('changelog_authors_changelog_slug_fkey', table.changelogSlug, changelogs.slug),
        fk('changelog_authors_user_id_fkey', table.userId, users.id),
    ],
)
