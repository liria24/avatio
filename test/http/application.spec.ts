import { randomUUID } from 'node:crypto'
import { glob, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'

import { bookmarks, sessions, setups, setupTags, users } from '../../database/schema'
import { startTestRuntime, type FixtureUser, type TestRuntime } from '../helpers/runtime'
import { draftContent, fixturePng, seedCatalogItem, seedSetup } from '../helpers/seeds'

let runtime: TestRuntime
let bannedAdmin: FixtureUser
beforeAll(async () => {
    runtime = await startTestRuntime()
    bannedAdmin = await runtime.createUser({ role: 'admin' })
    await runtime.db.update(users).set({ banned: true }).where(eq(users.id, bannedAdmin.id))
})
afterAll(async () => {
    await runtime?.clean()
})

const req = (path: string, user?: FixtureUser, init: RequestInit = {}) => {
    const headers = new Headers(user?.headers)
    headers.set('origin', 'http://localhost:3000')
    if (typeof init.body === 'string') headers.set('content-type', 'application/json')
    for (const [k, v] of new Headers(init.headers)) headers.set(k, v)
    return fetch(`http://localhost:3000${path}`, { ...init, headers })
}
const jsonReq = (
    path: string,
    user: FixtureUser | undefined,
    method: string,
    body: unknown,
    headers?: HeadersInit,
) => req(path, user, { method, headers, body: JSON.stringify(body) })
const getJson = async <T = Record<string, unknown>>(
    path: string,
    user?: FixtureUser,
    init?: RequestInit,
) => (await (await req(path, user, init)).json()) as T
const statusOf = async (path: string, user?: FixtureUser, init?: RequestInit) =>
    (await req(path, user, init)).status
const jsonStatus = async (
    path: string,
    user: FixtureUser | undefined,
    method: string,
    body: unknown,
    headers?: HeadersInit,
) => (await jsonReq(path, user, method, body, headers)).status
const uploadPng = (
    user: FixtureUser,
    blob = new Blob([new Uint8Array(fixturePng())], { type: 'image/png' }),
    name = 'fixture.png',
) => {
    const form = new FormData()
    form.set('path', 'setup')
    form.set('blob', blob, name)
    return req('/api/images', user, { method: 'POST', body: form })
}

const endpoints = await Array.fromAsync(glob('layers/admin/server/api/admin/**/*.ts'), (file) => {
    const match = file
        .replaceAll('\\', '/')
        .match(/server\/api\/(.+?)(?:\.(get|post|put|patch|delete))?\.ts$/)
    if (!match?.[1]) throw new Error(`Unsupported API route: ${file}`)
    return {
        path: `/api/${match[1].replace(/\/index$/, '').replace(/\[\.\.\.[^\]]+\]|\[[^\]]+\]/g, 'test')}`,
        method: (match[2] ?? 'get').toUpperCase(),
    }
})

describe('real HTTP authorization and ownership', () => {
    it('keeps omitted relational filters, private visibility, bookmarks and pagination under rc.5', async () => {
        const [owner, other] = await Promise.all([runtime.createUser(), runtime.createUser()])
        const [publicSetup, privateSetup, , otherPrivate] = await Promise.all([
            seedSetup(runtime, owner),
            seedSetup(runtime, owner, { public: false }),
            seedSetup(runtime, owner, { hidden: true }),
            seedSetup(runtime, other, { public: false }),
        ])
        const emptyId = randomUUID()
        await runtime.db
            .insert(setups)
            .values({ id: emptyId, userId: owner.id, name: 'Empty', public: true })
        await runtime.db.insert(setupTags).values({ setupId: publicSetup.id, tag: 'filter-test' })
        const listIds = async (query: string, viewer?: FixtureUser) => {
            const res = await req(`/api/setups?${query}`, viewer)
            expect(res.status).toBe(200)
            return ((await res.json()) as { data: { id: string }[] }).data.map((r) => r.id)
        }
        const byOwner = `username=${owner.username}`
        expect((await listIds(byOwner)).sort()).toEqual([publicSetup.id, emptyId].sort())
        expect((await listIds(`${byOwner}&includePrivate=true`, owner)).sort()).toEqual(
            [publicSetup.id, privateSetup.id, emptyId].sort(),
        )
        expect((await listIds(`${byOwner}&includePrivate=true`, other)).sort()).toEqual(
            [publicSetup.id, emptyId].sort(),
        )
        expect([
            await listIds(`${byOwner}&itemId=${publicSetup.item.id}`),
            await listIds(`${byOwner}&tag=filter-test`),
            await listIds(`${byOwner}&tag=absent`),
        ]).toEqual([[publicSetup.id], [publicSetup.id], []])
        const [p1, p2] = await Promise.all([
            listIds(`${byOwner}&limit=1&page=1&orderBy=name`),
            listIds(`${byOwner}&limit=1&page=2&orderBy=name`),
        ])
        expect([p1.length, p2.length]).toEqual([1, 1])
        expect(p1[0]).not.toBe(p2[0])
        await runtime.db.insert(bookmarks).values(
            [publicSetup, privateSetup, otherPrivate].map((s) => ({
                userId: owner.id,
                setupId: s.id,
            })),
        )
        expect((await listIds('bookmarked=true', owner)).sort()).toEqual(
            [publicSetup.id, privateSetup.id].sort(),
        )
        expect(await statusOf('/api/setups?bookmarked=true')).toBe(401)
        await runtime.db.update(users).set({ banned: true }).where(eq(users.id, owner.id))
        expect(await listIds(byOwner)).toEqual([])
        for (const [flag, len] of [
            ['true', 4],
            ['false', 0],
        ] as const) {
            const res = await req(
                `/api/admin/setups?username=${owner.username}&banned=${flag}`,
                runtime.admin,
            )
            expect([res.status, ((await res.json()) as unknown[]).length]).toEqual([200, len])
        }
        expect(await statusOf('/api/admin/user', runtime.admin)).toBe(200)
    })

    it.each(['cleanup', 'report'])('rejects unsafe HTTP requests to the %s job', async (job) => {
        const path = `/api/admin/job/${job}`
        for (const method of ['GET', 'HEAD'])
            expect(await statusOf(path, runtime.admin, { method })).toBe(405)
        for (const origin of ['https://evil.test', 'null', 'http://localhost:3000/'])
            expect(
                await statusOf(path, runtime.admin, { method: 'POST', headers: { origin } }),
            ).toBe(403)
        expect(
            (
                await fetch(`${runtime.origin}${path}`, {
                    method: 'POST',
                    headers: runtime.admin.headers,
                })
            ).status,
        ).toBe(403)
    })

    it('round-trips raw Setup and draft text through real HTTP persistence and edits', async () => {
        const owner = await runtime.createUser()
        const item = await seedCatalogItem(runtime)
        const text = 'A & B / A &amp; B / <b>literal</b>'
        const input = {
            name: text,
            description: text,
            tags: [{ tag: 'a+b/#&日本語' }],
            items: [{ itemId: item.id, note: text, shapekeys: [{ name: text, value: 0.5 }] }],
        }
        const created = await jsonReq('/api/setups', owner, 'POST', input, {
            'idempotency-key': randomUUID(),
        })
        expect(created.status).toBe(200)
        const { id: setupId } = (await created.json()) as { id: string }
        for (let save = 0; save < 2; save++) {
            expect(await jsonStatus(`/api/setups/${setupId}`, owner, 'PUT', input)).toBe(200)
            expect(await getJson(`/api/me/setups/${setupId}`, owner)).toMatchObject({
                name: text,
                description: text,
                tags: ['a+b/#&日本語'],
                entries: [{ note: text, shapekeys: [{ name: text, value: 0.5 }] }],
            })
        }
        const id = randomUUID()
        const content = { ...draftContent(text), description: text }
        for (let expectedRevision = 0; expectedRevision < 2; expectedRevision++) {
            expect(
                await jsonStatus(`/api/setup-drafts/${id}`, owner, 'PUT', {
                    expectedRevision,
                    setupId: null,
                    content,
                }),
            ).toBe(200)
            expect(await getJson(`/api/setup-drafts/${id}`, owner)).toMatchObject({ content })
        }
    })

    it.each(endpoints)(
        '$method $path rejects anonymous and banned-admin requests',
        async ({ path, method }) => {
            expect([
                await statusOf(path, undefined, { method }),
                await statusOf(path, bannedAdmin, { method }),
            ]).toEqual([401, 403])
        },
    )

    it('distinguishes ordinary users, admins, banned admins, and invalid sessions', async () => {
        const [user, banned, revoked] = await Promise.all([
            runtime.createUser(),
            runtime.createUser({ role: 'admin' }),
            runtime.createUser(),
        ])
        expect([
            await statusOf('/api/admin/config', user),
            await statusOf('/api/admin/config', runtime.admin),
            await statusOf('/api/auth/admin/list-users', user),
            await statusOf('/api/auth/admin/list-users', runtime.admin),
        ]).toEqual([403, 200, 404, 404])
        await runtime.db.update(users).set({ banned: true }).where(eq(users.id, banned.id))
        expect([401, 403]).toContain(await statusOf('/api/admin/config', banned))
        expect(
            await statusOf('/api/setup-drafts', undefined, {
                headers: { cookie: `${user.cookies[0]!.name}=forged` },
            }),
        ).toBe(401)
        await runtime.db
            .update(sessions)
            .set({ expiresAt: new Date(0) })
            .where(eq(sessions.id, user.session.id))
        await runtime.db.delete(sessions).where(eq(sessions.id, revoked.session.id))
        expect([
            await statusOf('/api/setup-drafts', user),
            await statusOf('/api/setup-drafts', revoked),
        ]).toEqual([401, 401])
    })

    it.each([{ public: false }, { hidden: true }])(
        'keeps restricted Setup reads cookie-independent: %j',
        async (options) => {
            const [owner, other] = await Promise.all([runtime.createUser(), runtime.createUser()])
            const setup = await seedSetup(runtime, owner, options)
            for (const v of [undefined, owner, other, runtime.admin])
                expect(await statusOf(`/api/setups/${setup.id}`, v)).toBe(404)
            for (const v of [owner, runtime.admin]) {
                const res = await req(`/api/me/setups/${setup.id}`, v)
                expect(res.status).toBe(200)
                expect(res.headers.get('cache-control')).toContain('no-store')
            }
            expect(await statusOf(`/api/me/setups/${setup.id}`, other)).toBe(404)
            const body = { name: 'Forbidden edit', items: [{ itemId: setup.item.id }] }
            for (const v of [other, runtime.admin])
                expect(await jsonStatus(`/api/setups/${setup.id}`, v, 'PUT', body)).toBe(404)
            expect(await jsonStatus(`/api/setups/${setup.id}`, owner, 'PUT', body)).toBe(200)
        },
    )

    it('tags public reads, redirects legacy URLs, and enforces draft CAS ownership', async () => {
        const [owner, other] = await Promise.all([runtime.createUser(), runtime.createUser()])
        const setup = await seedSetup(runtime, owner)
        const res = await req(`/api/setups/${setup.id}`)
        expect(res.status).toBe(200)
        expect(res.headers.get('cache-control')).not.toContain('no-store')
        expect(res.headers.get('cache-tag')).toContain(setup.id)
        for (const prefix of ['', '/en']) {
            const legacy = await req(`${prefix}/setup/${setup.id}?fixture=1`, undefined, {
                redirect: 'manual',
            })
            const loc = new URL(legacy.headers.get('location')!, runtime.origin)
            expect([legacy.status, loc.pathname, loc.search]).toEqual([
                308,
                `${prefix}/${setup.id}`,
                '?fixture=1',
            ])
        }
        const id = randomUUID()
        const save = (user: FixtureUser, expectedRevision: number, name: string) =>
            jsonStatus(`/api/setup-drafts/${id}`, user, 'PUT', {
                expectedRevision,
                setupId: null,
                content: draftContent(name),
            })
        expect([
            await save(owner, 0, 'Original'),
            await statusOf(`/api/setup-drafts/${id}`, other),
            await statusOf(`/api/setup-drafts/${id}`, other, { method: 'DELETE' }),
            await save(owner, 1, 'Committed'),
            await save(owner, 1, 'Stale overwrite'),
        ]).toEqual([200, 404, 404, 200, 409])
        expect(await getJson(`/api/setup-drafts/${id}`, owner)).toMatchObject({
            revision: 2,
            content: { name: 'Committed' },
        })
    })

    it('checks multipart image bytes and owner keys through HTTP', async () => {
        const [owner, other] = await Promise.all([runtime.createUser(), runtime.createUser()])
        const uploaded = await uploadPng(owner)
        expect(uploaded.status).toBe(200)
        const image = (await uploaded.json()) as { url: string; objectKey: string }
        expect([
            image.objectKey.startsWith(`setup/${owner.id}/`),
            (await fetch(image.url)).status,
        ]).toEqual([true, 200])
        const setup = await seedSetup(runtime, other)
        expect([
            await jsonStatus(`/api/setups/${setup.id}`, other, 'PUT', {
                items: [{ itemId: setup.item.id }],
                images: [image.url],
                imageMetadata: { [image.url]: image },
            }),
            (await uploadPng(owner, new Blob(['invalid'], { type: 'image/png' }), 'bad.png'))
                .status,
            await statusOf('/api/_local/files/..%2f..%2fpackage.json'),
        ]).toEqual([400, 400, 400])
    })

    it('preserves stable image IDs and points when images are reordered or removed', async () => {
        const [owner, ordinary] = await Promise.all([
            runtime.createUser({ role: 'admin' }),
            runtime.createUser(),
        ])
        const item = await seedCatalogItem(runtime)
        const entryId = randomUUID()
        const images: (Record<string, unknown> & { id: string; url: string })[] = []
        for (let i = 0; i < 2; i++) {
            const res = await uploadPng(owner)
            expect(res.status).toBe(200)
            images.push({
                ...((await res.json()) as Record<string, unknown> & { url: string }),
                id: randomUUID(),
            })
        }
        const metadata = Object.fromEntries(images.map((img) => [img.url, img]))
        const points = images.map((img) => ({
            id: randomUUID(),
            imageId: img.id,
            entryId,
            x: 0.25,
            y: 0.75,
        }))
        const [items, disabled] = [
            [{ id: entryId, itemId: item.id }],
            { 'x-fixture-item-points': 'off' },
        ]
        const created = await jsonReq(
            '/api/setups',
            owner,
            'POST',
            {
                name: 'Stable image contract',
                items,
                images: images.map((i) => i.url),
                imageMetadata: metadata,
                points,
            },
            { 'Idempotency-Key': randomUUID() },
        )
        expect(created.status).toBe(200)
        const { id } = (await created.json()) as { id: string }
        const [path, viewerPath] = [`/api/setups/${id}`, `/api/me/setups/${id}`]
        expect(
            await jsonStatus('/api/setups', ordinary, 'POST', {
                name: 'Disallowed points',
                items,
                points,
            }),
        ).toBe(403)
        for (const v of [undefined, ordinary, owner])
            expect(await getJson(path, v)).not.toHaveProperty('points')
        for (const v of [ordinary, bannedAdmin])
            expect(await getJson(viewerPath, v)).not.toHaveProperty('points')
        const hidden = await req(viewerPath, owner, { headers: disabled })
        expect(hidden.headers.get('cache-control')).toContain('no-store')
        expect(await hidden.json()).not.toHaveProperty('points')
        expect(await getJson(viewerPath, owner)).toHaveProperty(
            'points',
            expect.arrayContaining(points),
        )
        expect(await jsonStatus(path, owner, 'PUT', { items, points: [] }, disabled)).toBe(403)
        const regularEdit = await jsonReq(
            path,
            owner,
            'PUT',
            { items, description: 'Ordinary edit while the flag is off' },
            disabled,
        )
        expect(regularEdit.status).toBe(200)
        expect(await regularEdit.json()).not.toHaveProperty('points')
        expect(await getJson(viewerPath, owner)).toHaveProperty(
            'points',
            expect.arrayContaining(points),
        )
        const edit = async (ordered: typeof images, retainedPoints: typeof points) => {
            expect(
                await jsonStatus(path, owner, 'PUT', {
                    items,
                    images: ordered.map((i) => i.url),
                    imageMetadata: metadata,
                    points: retainedPoints,
                }),
            ).toBe(200)
            return getJson<{ images: { id: string; position: number }[]; points: typeof points }>(
                viewerPath,
                owner,
            )
        }
        const reordered = await edit([images[1]!, images[0]!], points)
        expect(reordered.images.map((i) => i.id)).toEqual([images[1]!.id, images[0]!.id])
        expect(reordered.points).toEqual(expect.arrayContaining(points))
        const removed = await edit([images[1]!], [points[1]!])
        expect(removed.images).toMatchObject([{ id: images[1]!.id, position: 0 }])
        expect(removed.points).toEqual([points[1]])
        const draftPath = `/api/setup-drafts/${randomUUID()}`
        const content = {
            ...draftContent('Draft with points'),
            images: [images[1]!.url],
            imageMetadata: metadata,
            items: [
                { ...items[0], category: 'other', note: '', unsupported: false, shapekeys: [] },
            ],
        }
        const saveDraft = (
            rev: number,
            draft: typeof content & { points?: typeof points },
            headers?: HeadersInit,
        ) =>
            jsonStatus(
                draftPath,
                owner,
                'PUT',
                { expectedRevision: rev, setupId: id, content: draft },
                headers,
            )
        expect(
            await jsonStatus(`/api/setup-drafts/${randomUUID()}`, owner, 'PUT', {
                expectedRevision: 0,
                setupId: null,
                content,
            }),
        ).toBe(400)
        expect([
            await saveDraft(0, { ...content, points: removed.points }),
            await saveDraft(1, { ...content, points: [] }, disabled),
            await saveDraft(1, { ...content, description: 'Draft autosave' }, disabled),
        ]).toEqual([200, 403, 200])
        const hiddenDraft = await req(draftPath, owner, { headers: disabled })
        expect(hiddenDraft.headers.get('cache-control')).toContain('no-store')
        expect(await hiddenDraft.json()).toHaveProperty('content.points', [])
        expect(await getJson(draftPath, owner)).toMatchObject({
            content: { points: removed.points, description: 'Draft autosave' },
        })
        expect([
            await statusOf(draftPath, owner, { method: 'DELETE', headers: disabled }),
            await statusOf(draftPath, owner),
        ]).toEqual([200, 404])
    })

    it('retains legal provenance, rejects stale review and fails closed when content is unavailable', async () => {
        const user = await runtime.createUser({ initialLegal: true })
        const status = await req('/api/avatio/legal/status?locale=en', user)
        expect(status.status).toBe(200)
        expect(status.headers.get('cache-control')).toContain('no-store')
        const before = (await status.json()) as {
            needsAgreement: boolean
            documents: { document: string; version: string; sourceRevision: string }[]
        }
        expect(before.needsAgreement).toBe(true)
        expect(JSON.stringify(before)).not.toMatch(/frontmatter|nodes|Markdown/)
        expect(await jsonStatus('/api/users/me/settings', user, 'PUT', { showNSFW: true })).toBe(
            403,
        )
        const path = join(runtime.root, 'content/ja/terms.md')
        const original = await readFile(path, 'utf8')
        try {
            await writeFile(path, original.replace('2020-01-01', '2021-01-01'))
            expect(
                await jsonStatus('/api/avatio/legal/accept', user, 'POST', {
                    locale: 'en',
                    documents: before.documents,
                }),
            ).toBe(409)
            const current = await getJson<typeof before>('/api/avatio/legal/status?locale=en', user)
            for (let i = 0; i < 2; i++)
                expect(
                    await jsonStatus('/api/avatio/legal/accept', user, 'POST', {
                        locale: 'en',
                        documents: current.documents,
                    }),
                ).toBe(200)
            expect(await getJson('/api/avatio/legal/status?locale=en', user)).toMatchObject({
                needsAgreement: false,
            })
            expect(
                await jsonStatus('/api/users/me/settings', user, 'PUT', { showNSFW: true }),
            ).toBe(200)
            const rows = await runtime.db.query.legalAcceptances.findMany({
                where: { userId: user.id },
            })
            expect([
                rows.length,
                rows.every(
                    (r) => r.sourceLocale === 'ja' && r.sourceRevision.startsWith('sha256:'),
                ),
            ]).toEqual([2, true])
            await rename(path, `${path}.unavailable`)
            expect(await statusOf('/api/avatio/legal/status?locale=en', user)).toBe(503)
        } finally {
            await writeFile(path, original)
        }
    })
})
