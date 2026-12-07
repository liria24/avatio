import { describe, expect, it } from 'vitest'

import {
    buildReleaseSection,
    buildReleaseTitle,
    extractHighlights,
    mergeReleaseBody,
    parseCommit,
} from '../../../scripts/releasePr'

describe('releasePr script helpers', () => {
    it('parses conventional, scoped, breaking, and non-conventional commits', () => {
        expect(parseCommit('abcdef1234567\u001fAlice\u001ffeat(catalog): add FTS5 search')).toEqual(
            {
                sha: 'abcdef1234567',
                shortSha: 'abcdef1',
                subject: 'feat(catalog): add FTS5 search',
                author: 'Alice',
                type: 'feat',
                scope: 'catalog',
                description: 'add FTS5 search',
                breaking: false,
            },
        )
        expect(
            parseCommit('1234567890abc\u001fBob\u001fbuild(deps)!: bump nuxt to 4.7'),
        ).toMatchObject({
            type: 'deps',
            scope: 'deps',
            breaking: true,
        })
        expect(parseCommit('9999999999999\u001fEve\u001fQuick typo fix')).toMatchObject({
            type: 'other',
            scope: null,
            description: 'Quick typo fix',
        })
        expect(parseCommit('')).toBeNull()
    })

    it('detects D1 migrations, deployment configs, workflows, and dependencies', () => {
        expect(
            extractHighlights([
                'drizzle/20261206224520_performance-indexes/migration.sql',
                'drizzle/20261206224812_catalog-fts5/migration.sql',
                'deployment/production/wrangler.json',
                '.github/workflows/quality.yml',
                'bun.lock',
            ]),
        ).toEqual({
            migrations: [
                'drizzle/20261206224520_performance-indexes/migration.sql',
                'drizzle/20261206224812_catalog-fts5/migration.sql',
            ],
            deployments: ['deployment/production/wrangler.json'],
            workflows: ['.github/workflows/quality.yml'],
            dependencies: true,
        })
    })

    it('renders categorized release body and preserves manual notes outside markers', () => {
        const commits = [
            parseCommit('aaaaaaa111111\u001fA\u001ffeat(ui): adopt UI SDK')!,
            parseCommit('bbbbbbb222222\u001fB\u001fperf(db): add FTS5 index')!,
        ]
        const title = buildReleaseTitle('main', 'development', commits.length)
        expect(title).toBe('release: development -> main (2 commits)')

        const section = buildReleaseSection({
            repository: 'liria24/avatio',
            baseBranch: 'main',
            headBranch: 'development',
            previewUrl: 'https://dev.avatio.me',
            commits,
            changedFiles: ['drizzle/20261206224812_catalog-fts5/migration.sql'],
        })
        expect(section).toContain('https://dev.avatio.me')
        expect(section).toContain('D1 Migrations (1)')
        expect(section).toContain('### Features')
        expect(section).toContain('### Performance')
        expect(section).toContain('**merge commit**')

        const existing =
            'Owner release note.\n\n<!-- release-pr:start -->\nold\n<!-- release-pr:end -->\n\nPost-deploy checklist.'
        const merged = mergeReleaseBody(existing, section)
        expect(merged.startsWith('Owner release note.')).toBe(true)
        expect(merged.endsWith('Post-deploy checklist.')).toBe(true)
        expect(merged).not.toContain('\nold\n')
        expect(merged).toContain('adopt UI SDK')
    })
})
