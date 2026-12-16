import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createGithubContentSource } from '@avatio/nuxt/runtime/server/content/github'
import { createLocalContentService } from '@avatio/nuxt/runtime/server/content/local'
import { createAvatioContentService } from '@avatio/nuxt/runtime/server/content/service'
import type { KVNamespace } from '@cloudflare/workers-types'
import kvDriver from 'unstorage/drivers/cloudflare-kv-binding'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

const markdown = (body = 'Original') =>
    `---\ntitle: Terms\nversion: '2026-01-01'\neffectiveDate: '2026-01-01'\n---\n## Heading\n${body}\n`
const requestUrl = (input: string | URL | Request) =>
    input instanceof Request ? input.url : String(input)
const gitPacket = (text: string) =>
    (new TextEncoder().encode(text).length + 4).toString(16).padStart(4, '0') + text
const gitReferences = (commit: string) =>
    `${gitPacket('# service=git-upload-pack\n')}0000${gitPacket(`${commit} HEAD\0symref=HEAD:refs/heads/main\n`)}${gitPacket(`${'c'.repeat(40)} refs/heads/日本語\n`)}${gitPacket(`${commit} refs/heads/main\n`)}0000`

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

const createGithubKvHarness = (initialCommit = 'a'.repeat(40)) => {
    let commit = initialCommit
    const fetcher = vi.fn(async (input: string | URL | Request) => {
        const url = requestUrl(input)
        if (url.includes('/info/refs?service=git-upload-pack'))
            return new Response(gitReferences(commit))
        if (url.startsWith('https://ungh.cc/') && url.endsWith(`/files/${commit}`))
            return Response.json({
                files: ['terms', 'privacy-policy'].map((s) => ({ path: `content/ja/${s}.md` })),
            })
        if (new URL(url).hostname === 'raw.githubusercontent.com')
            return new Response(markdown(commit))
        throw new Error(`Unexpected content URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetcher)
    const [values, writes] = [new Map<string, string>(), new Set<string>()]
    const binding = {
        get: vi.fn(async (k: string) => values.get(k) ?? null),
        put: vi.fn(async (k: string, v: string) => {
            if (writes.has(k)) throw new Error(`KV key written twice in one request: ${k}`)
            writes.add(k)
            values.set(k, v)
        }),
        delete: vi.fn(async (k: string) => void values.delete(k)),
        list: vi.fn(async () => ({
            keys: [...values.keys()].map((name) => ({ name })),
            list_complete: true,
        })),
    } as unknown as KVNamespace
    const create = () =>
        createAvatioContentService({
            ...createGithubContentSource({
                repo: 'liria24/avatio',
                branch: 'main',
                path: 'content',
            }),
            locales: ['ja', 'en'],
            fallbackLocale: 'ja',
            cache: { driver: kvDriver({ binding }), ttl: 300_000, swr: false },
        })
    return {
        fetcher,
        values,
        writes,
        create,
        setCommit: (n: string) => (commit = n),
        getCommit: () => commit,
    }
}

describe('comark authored content', () => {
    it('uses filesystem content, live edits, shared TOC, and intentional Japanese fallback', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'avatio-content-'))
        try {
            await Promise.all([mkdir(join(dir, 'ja')), mkdir(join(dir, 'en'))])
            await Promise.all(
                [
                    ['ja/terms.md', markdown()],
                    ['ja/privacy-policy.md', markdown()],
                    ['ja/faq.md', markdown('## Avatioとは')],
                    ['en/faq.md', markdown('## About Avatio')],
                ].map(([rel, body]) => writeFile(join(dir, rel!), body!)),
            )
            const service = createLocalContentService(dir, ['ja', 'en'], 'ja')
            const page = await service.getPage('terms', 'en')
            expect(page).toMatchObject({
                locale: 'ja',
                requestedLocale: 'en',
                isFallback: true,
                source: {
                    path: 'content/ja/terms.md',
                    sourceRevision: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
                },
            })
            expect([
                (await service.getPage('faq', 'en'))?.isFallback,
                (await service.getPage('faq', 'ja'))?.toc.some((l) => l.text === 'Avatioとは'),
                await service.getPage('missing', 'en'),
            ]).toEqual([false, true, null])
            const metadata = await service.getLegalDocuments('en')
            expect(metadata).toHaveLength(2)
            expect(metadata[0]).not.toHaveProperty('document.nodes')
            expect(JSON.stringify(metadata)).not.toContain('frontmatter')
            await writeFile(join(dir, 'ja', 'terms.md'), markdown('Correction'))
            const edited = await createLocalContentService(dir, ['ja'], 'ja').getPage('terms', 'ja')
            expect(edited?.source.sourceRevision).not.toBe(page?.source.sourceRevision)
            expect(edited?.frontmatter.version).toBe(page?.frontmatter.version)
        } finally {
            await rm(dir, { recursive: true, force: true })
        }
    })

    it('pins GitHub to one commit, caches metadata, refreshes on expiry, and heals missing provenance', async () => {
        const { fetcher, values, writes, create, setCommit, getCommit } = createGithubKvHarness()
        const expire = (pred: (k: string) => boolean) => {
            for (const [k, v] of values)
                if (pred(k)) values.set(k, JSON.stringify({ ...JSON.parse(v), time: 0 }))
            writes.clear()
        }
        const metadata = await create().getLegalDocuments('en')
        expect(metadata[0]).toMatchObject({ locale: 'ja', sourceCommit: getCommit() })
        expect(
            fetcher.mock.calls
                .filter(([u]) => new URL(requestUrl(u)).hostname === 'raw.githubusercontent.com')
                .every(([u]) => requestUrl(u).includes(getCommit())),
        ).toBe(true)

        fetcher.mockClear()
        writes.clear()
        const page = await create().getPage('terms', 'en')
        expect(fetcher).not.toHaveBeenCalled()
        expect(page?.source).toMatchObject({
            sourceRevision: metadata[0]?.sourceRevision,
            sourceCommit: getCommit(),
        })
        expect(page?.source.sourceUrl).toContain(`/blob/${getCommit()}/content/ja/terms.md`)
        expect(values.size).toBeGreaterThan(0)

        writes.clear()
        expect((await create().getPage('terms', 'en'))?.source).toEqual(page?.source)
        expect(fetcher).not.toHaveBeenCalled()

        for (const [k, v] of values) {
            if (!k.endsWith('ja:terms.md')) continue
            const env = JSON.parse(v) as { value: { meta: Record<string, unknown> }; time: number }
            delete env.value.meta.provenance
            values.set(k, JSON.stringify(env))
        }
        writes.clear()
        const healed = await create().getPage('terms', 'en')
        expect(fetcher).not.toHaveBeenCalled()
        expect(healed?.source).toMatchObject({
            sourceRevision: metadata[0]?.sourceRevision,
            sourceCommit: getCommit(),
        })

        expire((k) => k.endsWith('manifest'))
        setCommit('b'.repeat(40))
        const refreshed = await create().getPage('terms', 'en')
        expect(refreshed?.source.sourceCommit).toBe(getCommit())
        expect(refreshed?.source.sourceRevision).not.toBe(page?.source.sourceRevision)
        expect(refreshed?.frontmatter.version).toBe(page?.frontmatter.version)

        expire((k) => !k.endsWith('manifest'))
        setCommit('d'.repeat(40))
        const corrected = await create().getPage('terms', 'en')
        expect([
            corrected?.source.sourceCommit,
            (await create().getLegalDocuments('en'))[0]?.sourceRevision,
        ]).toEqual([getCommit(), corrected?.source.sourceRevision])
    })

    it.each(['0003', 'xxxx', '000aabc', gitPacket(`${'a'.repeat(40)} refs/heads/other\n`)])(
        'rejects malformed or missing Git branch advertisements: %s',
        async (ad) => {
            vi.stubGlobal(
                'fetch',
                vi.fn(async () => new Response(ad)),
            )
            await expect(
                createGithubContentSource({
                    repo: 'liria24/avatio',
                    branch: 'main',
                    path: 'content',
                }).source.keys(),
            ).rejects.toThrow()
        },
    )

    it('fails closed when the content source or persistent cache fails', async () => {
        const options = {
            source: {
                keys: async () => ['ja/terms.md'],
                getItem: async () => Promise.reject(new Error('offline')),
                getItemRaw: async () => new Uint8Array(),
            },
            sourceMetadata: () => ({ path: 'content/ja/terms.md' }),
            locales: ['ja'],
            fallbackLocale: 'ja',
        }
        await expect(
            createAvatioContentService({ ...options, cache: false }).getLegalDocuments('ja'),
        ).rejects.toThrow()
        const binding = {
            get: async () => Promise.reject(new Error('KV unavailable')),
        } as unknown as KVNamespace
        await expect(
            createAvatioContentService({
                ...options,
                cache: { driver: kvDriver({ binding }) },
            }).getLegalDocuments('ja'),
        ).rejects.toThrow()
    })
})
