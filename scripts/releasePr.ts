import { execFileSync } from 'node:child_process'

export interface ReleaseCommit {
    sha: string
    shortSha: string
    subject: string
    author: string
    type: string
    scope: string | null
    description: string
    breaking: boolean
}

export interface ReleaseHighlights {
    migrations: string[]
    deployments: string[]
    workflows: string[]
    dependencies: boolean
}

export interface ReleasePrContext {
    repository: string
    baseBranch: string
    headBranch: string
    previewUrl?: string
    commits: ReleaseCommit[]
    changedFiles: string[]
}

const MARKER_START = '<!-- release-pr:start -->'
const MARKER_END = '<!-- release-pr:end -->'

const SECTION_ORDER = [
    ['feat', 'Features'],
    ['perf', 'Performance'],
    ['fix', 'Fixes'],
    ['refactor', 'Refactors'],
    ['deps', 'Dependencies'],
    ['ci', 'CI / Build'],
    ['docs', 'Documentation'],
    ['test', 'Tests'],
    ['chore', 'Chores'],
    ['other', 'Other'],
] as const

const CONVENTIONAL_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i

export const parseCommit = (line: string): ReleaseCommit | null => {
    const [sha, author, ...subjectParts] = line.split('\u001f')
    const subject = subjectParts.join('\u001f').trim()
    if (!sha || !subject) return null
    const match = CONVENTIONAL_RE.exec(subject)
    const rawType = match?.[1]?.toLowerCase() ?? 'other'
    const scope = match?.[2]?.trim() || null
    const breaking = Boolean(match?.[3])
    const description = match?.[4]?.trim() || subject
    const type =
        rawType === 'build' || rawType === 'deps'
            ? scope === 'deps' || scope === 'deps-dev' || rawType === 'deps'
                ? 'deps'
                : 'ci'
            : SECTION_ORDER.some(([key]) => key === rawType)
              ? rawType
              : 'other'
    return {
        sha,
        shortSha: sha.slice(0, 7),
        subject,
        author: author?.trim() || '',
        type,
        scope,
        description,
        breaking,
    }
}

export const extractHighlights = (changedFiles: readonly string[]): ReleaseHighlights => ({
    migrations: changedFiles.filter((file) => /^drizzle\/.+\/migration\.sql$/.test(file)),
    deployments: changedFiles.filter((file) => file.startsWith('deployment/')),
    workflows: changedFiles.filter((file) => file.startsWith('.github/workflows/')),
    dependencies: changedFiles.some((file) => /(?:^|\/)package\.json$|^bun\.lock$/.test(file)),
})

export const buildReleaseTitle = (baseBranch: string, headBranch: string, commitCount: number) =>
    `release: ${headBranch} -> ${baseBranch} (${commitCount} commit${commitCount === 1 ? '' : 's'})`

export const buildReleaseSection = (ctx: ReleasePrContext): string => {
    const highlights = extractHighlights(ctx.changedFiles)
    const grouped = new Map<string, ReleaseCommit[]>()
    for (const commit of ctx.commits) {
        const list = grouped.get(commit.type) ?? []
        list.push(commit)
        grouped.set(commit.type, list)
    }

    const lines: string[] = [
        MARKER_START,
        `## Release Summary (\`${ctx.headBranch}\` → \`${ctx.baseBranch}\`)`,
        '',
        `- **Compare:** https://github.com/${ctx.repository}/compare/${ctx.baseBranch}...${ctx.headBranch}`,
        `- **Commits:** ${ctx.commits.length}`,
        ...(ctx.previewUrl ? [`- **Preview:** ${ctx.previewUrl}`] : []),
    ]

    const notices: string[] = []
    if (highlights.migrations.length)
        notices.push(
            `- **D1 Migrations (${highlights.migrations.length}):** ${highlights.migrations.map((m) => `\`${m}\``).join(', ')}`,
        )
    if (highlights.deployments.length)
        notices.push(
            `- **Cloudflare Config:** ${highlights.deployments.map((d) => `\`${d}\``).join(', ')}`,
        )
    if (highlights.workflows.length)
        notices.push(`- **Workflows:** ${highlights.workflows.map((w) => `\`${w}\``).join(', ')}`)
    if (highlights.dependencies) notices.push('- **Dependencies:** Manifests or `bun.lock` updated')

    if (notices.length) lines.push('', '### Deployment Checks', '', ...notices)

    for (const [key, heading] of SECTION_ORDER) {
        const commits = grouped.get(key)
        if (!commits?.length) continue
        lines.push('', `### ${heading}`, '')
        for (const c of commits) {
            const prefix = c.scope ? `**${c.scope}:** ` : ''
            const bang = c.breaking ? ' **[BREAKING]**' : ''
            lines.push(`- ${prefix}${c.description}${bang} (\`${c.shortSha}\`)`)
        }
    }

    lines.push(
        '',
        '> Use a **merge commit** (not squash/rebase) when merging this release PR into `main` so `development` and `main` histories stay aligned.',
        MARKER_END,
    )
    return lines.join('\n')
}

export const mergeReleaseBody = (existingBody: string | null | undefined, generated: string) => {
    const current = existingBody?.trim() ?? ''
    if (!current) return generated
    const start = current.indexOf(MARKER_START)
    const end = current.indexOf(MARKER_END)
    if (start !== -1 && end !== -1 && end >= start) {
        const before = current.slice(0, start).trimEnd()
        const after = current.slice(end + MARKER_END.length).trimStart()
        return [before, generated, after].filter(Boolean).join('\n\n')
    }
    return `${current}\n\n${generated}`
}

const git = (args: string[], cwd = process.cwd()) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

const resolveRef = (branch: string, cwd = process.cwd()) => {
    for (const candidate of [`origin/${branch}`, branch]) {
        try {
            git(['rev-parse', '--verify', candidate], cwd)
            return candidate
        } catch {
            // Try next candidate
        }
    }
    throw new Error(`Unable to resolve git ref for branch "${branch}"`)
}

export const collectGitReleaseContext = (
    repository: string,
    baseBranch: string,
    headBranch: string,
    previewUrl?: string,
    cwd = process.cwd(),
): ReleasePrContext => {
    const baseRef = resolveRef(baseBranch, cwd)
    const headRef = resolveRef(headBranch, cwd)
    const range = `${baseRef}..${headRef}`
    const rawLog = git(['log', '--no-merges', '--format=%H%x1f%an%x1f%s', range], cwd)
    const commits = rawLog
        ? rawLog
              .split('\n')
              .map(parseCommit)
              .filter((c): c is ReleaseCommit => c !== null)
        : []
    const rawFiles = git(['diff', '--name-only', `${baseRef}...${headRef}`], cwd)
    const changedFiles = rawFiles ? rawFiles.split('\n').filter(Boolean) : []
    return { repository, baseBranch, headBranch, previewUrl, commits, changedFiles }
}

interface GitHubPr {
    number: number
    html_url: string
    title: string
    body: string | null
    draft: boolean
}

const githubRequest = async <T>(
    token: string,
    path: string,
    init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> } = {},
): Promise<T> => {
    const response = await fetch(`https://api.github.com${path}`, {
        ...init,
        headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            ...init.headers,
        },
    })
    if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new Error(
            `GitHub API ${init.method ?? 'GET'} ${path} failed (${response.status}): ${text}`,
        )
    }
    return (await response.json()) as T
}

export const syncReleasePr = async (options: {
    repository: string
    baseBranch: string
    headBranch: string
    previewUrl?: string
    token?: string
    dryRun?: boolean
}) => {
    const ctx = collectGitReleaseContext(
        options.repository,
        options.baseBranch,
        options.headBranch,
        options.previewUrl,
    )
    const title = buildReleaseTitle(ctx.baseBranch, ctx.headBranch, ctx.commits.length)
    const section = buildReleaseSection(ctx)

    if (options.dryRun) {
        console.log(
            JSON.stringify(
                {
                    action: ctx.commits.length ? 'upsert-draft-pr' : 'close-if-open',
                    title,
                    commitCount: ctx.commits.length,
                    changedFiles: ctx.changedFiles.length,
                    body: section,
                },
                null,
                2,
            ),
        )
        return
    }

    if (!options.token) throw new Error('GITHUB_TOKEN is required unless --dry-run is set.')
    const [owner] = options.repository.split('/')
    const openPrs = await githubRequest<GitHubPr[]>(
        options.token,
        `/repos/${options.repository}/pulls?state=open&base=${encodeURIComponent(options.baseBranch)}&head=${encodeURIComponent(`${owner}:${options.headBranch}`)}`,
    )
    const existing = openPrs[0]

    if (!ctx.commits.length) {
        if (!existing) {
            console.log(`No unreleased commits between ${ctx.baseBranch} and ${ctx.headBranch}.`)
            return
        }
        await githubRequest(
            options.token,
            `/repos/${options.repository}/pulls/${existing.number}`,
            {
                method: 'PATCH',
                body: JSON.stringify({ state: 'closed' }),
            },
        )
        console.log(`Closed release PR #${existing.number} because no commits remain.`)
        return
    }

    const body = mergeReleaseBody(existing?.body, section)
    if (existing) {
        if (existing.title === title && (existing.body ?? '').trim() === body.trim()) {
            console.log(`Release PR #${existing.number} is already up to date.`)
            return
        }
        await githubRequest(
            options.token,
            `/repos/${options.repository}/pulls/${existing.number}`,
            {
                method: 'PATCH',
                body: JSON.stringify({ title, body }),
            },
        )
        console.log(`Updated release PR #${existing.number}: ${existing.html_url}`)
        return
    }

    const created = await githubRequest<GitHubPr>(
        options.token,
        `/repos/${options.repository}/pulls`,
        {
            method: 'POST',
            body: JSON.stringify({
                title,
                body,
                base: options.baseBranch,
                head: options.headBranch,
                draft: true,
            }),
        },
    )
    console.log(`Created draft release PR #${created.number}: ${created.html_url}`)
}

if (import.meta.main) {
    const dryRun = process.argv.includes('--dry-run')
    await syncReleasePr({
        repository: process.env.GITHUB_REPOSITORY || 'liria24/avatio',
        baseBranch: process.env.RELEASE_BASE_BRANCH || 'main',
        headBranch: process.env.RELEASE_HEAD_BRANCH || 'development',
        previewUrl: process.env.RELEASE_PREVIEW_URL || 'https://dev.avatio.me',
        token: process.env.GITHUB_TOKEN,
        dryRun,
    })
}
