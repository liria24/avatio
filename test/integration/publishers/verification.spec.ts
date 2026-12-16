import { SQLitePublisherRepository } from '@avatio/cloudflare'
import {
    createPublisherVerificationChallenge,
    PublisherVerificationError,
    PublisherVerificationProviderRegistry,
    verifyPublisherVerificationChallenge,
    type PublisherVerificationProvider,
} from '@avatio/core/publishers'
import type { ProviderHttpClient } from '@avatio/nuxt/runtime/server/catalog/providers'
import { BoothPublisherVerificationProvider } from '@avatio/nuxt/runtime/server/publishers/providers'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'

import { executeAppBatch } from '../../../server/utils/database'
import { createTestDb, qAll, seedSqliteUsers } from '../../helpers/d1'

let ctx: ReturnType<typeof createTestDb>
let repository: SQLitePublisherRepository
beforeEach(() => {
    ctx = createTestDb()
    repository = new SQLitePublisherRepository(ctx.db, (q) => executeAppBatch(ctx.db, q))
    seedSqliteUsers(ctx.sqlite, ['user', 'owner', 'other'])
})
afterEach(() => ctx.sqlite.close())

const provider = (key: string): PublisherVerificationProvider => ({
    key,
    async resolveTarget(url) {
        if (url.hostname !== `${key}.example`) return null
        return {
            source: {
                providerKey: key,
                externalId: 'same-id',
                canonicalUrl: url.href,
                name: key,
                image: null,
                providerVerified: false,
                metadata: {},
            },
            method: 'description',
            instruction: { type: 'description', url: url.href },
            proof: url.searchParams.get('proof'),
        }
    },
    verify: async ({ target, code }) => target.proof === code,
})
const registry = () =>
    new PublisherVerificationProviderRegistry([provider('first'), provider('second')])

describe('publisher verification', () => {
    it('isolates challenges by provider/source/user, expires them, and consumes once', async () => {
        const providers = registry()
        const now = new Date('2026-08-30T00:00:00Z')
        const challenge = await createPublisherVerificationChallenge({
            userId: 'user',
            url: new URL('https://first.example/item'),
            repository,
            providers,
            now,
            generateId: () => 'challenge',
            generateCode: () => 'secret',
        })
        const verify = (o: { id?: string; userId?: string; url?: string; now?: Date }) =>
            verifyPublisherVerificationChallenge({
                id: o.id ?? challenge.id,
                userId: o.userId ?? 'user',
                url: new URL(o.url ?? 'https://first.example/item?proof=secret'),
                repository,
                providers,
                now: o.now ?? now,
            })
        await expect(
            verify({ url: 'https://second.example/item?proof=secret' }),
        ).rejects.toMatchObject({ code: 'target-mismatch' })
        await expect(verify({ userId: 'other' })).rejects.toBeInstanceOf(PublisherVerificationError)
        expect((await verify({})).publisherSourceId).toBe(challenge.source.id)
        await expect(verify({})).rejects.toMatchObject({ code: 'challenge-not-found' })

        const expiring = await createPublisherVerificationChallenge({
            userId: 'owner',
            url: new URL('https://first.example/item'),
            repository,
            providers,
            now: new Date(0),
            generateId: () => 'expiring',
            generateCode: () => 'secret',
        })
        await expect(
            verify({ id: expiring.id, userId: 'owner', now: new Date(16 * 60 * 1000) }),
        ).rejects.toMatchObject({ code: 'challenge-expired' })
    })

    it('removes one source ownership without affecting another source or unrelated badges', async () => {
        const providers = registry()
        const owned = []
        for (const key of ['first', 'second']) {
            const c = await createPublisherVerificationChallenge({
                userId: 'owner',
                url: new URL(`https://${key}.example/item`),
                repository,
                providers,
                generateCode: () => 'secret',
            })
            owned.push(
                await verifyPublisherVerificationChallenge({
                    id: c.id,
                    userId: 'owner',
                    url: new URL(`https://${key}.example/item?proof=secret`),
                    repository,
                    providers,
                }),
            )
        }
        const badges = (uid: string) =>
            qAll(
                ctx.sqlite,
                'SELECT badge FROM user_badges WHERE user_id = ? ORDER BY badge',
                uid,
            ).map((r) => r.badge)
        ctx.sqlite.exec(
            "INSERT INTO user_badges (user_id, badge) VALUES ('owner', 'shop_owner'), ('owner', 'contributor'), ('other', 'publisher_owner')",
        )
        ctx.sqlite
            .prepare(
                "INSERT INTO publisher_source_ownerships (id, user_id, publisher_source_id, method, verified_at) VALUES ('other-ownership', 'other', ?, 'description', 1)",
            )
            .run(owned[0]!.publisherSourceId)
        expect([
            await repository.deleteOwnership(owned[0]!.id, 'other'),
            (await repository.listOwnerships('owner')).length,
        ]).toEqual([false, 2])
        expect(await repository.deleteOwnership(owned[0]!.id, 'owner')).toBe(true)
        expect([
            (await repository.listOwnerships('owner')).map((r) => r.id),
            badges('owner'),
        ]).toEqual([[owned[1]!.id], ['contributor', 'publisher_owner', 'shop_owner']])
        expect(await repository.deleteOwnership(owned[1]!.id, 'owner')).toBe(true)
        expect([
            await repository.listOwnerships('owner'),
            badges('owner'),
            badges('other'),
        ]).toEqual([[], ['contributor'], ['publisher_owner']])
    })

    it('checks BOOTH descriptions without applying catalog admission', async () => {
        const adapter = new BoothPublisherVerificationProvider({
            http: {
                get: (async (url: string) => (
                    expect(url).toBe('https://booth.pm/ja/items/123.json'),
                    {
                        status: 200,
                        ok: true,
                        data: {
                            id: '123',
                            url: 'https://booth.pm/items/123',
                            name: 'Item',
                            description: 'challenge-code',
                            price: '100',
                            wish_lists_count: 0,
                            is_adult: false,
                            category: { id: 999999, name: 'Not admitted' },
                            images: [],
                            tags: [],
                            variations: [],
                            shop: {
                                subdomain: 'publisher',
                                name: 'Publisher',
                                thumbnail_url: '',
                                url: 'https://publisher.booth.pm/',
                                verified: false,
                            },
                        },
                    }
                )) as ProviderHttpClient['get'],
            },
        })
        const target = await adapter.resolveTarget(new URL('https://booth.pm/items/123'))
        expect(target?.source.externalId).toBe('publisher')
        await expect(adapter.verify({ target: target!, code: 'challenge-code' })).resolves.toBe(
            true,
        )
        await expect(adapter.verify({ target: target!, code: 'wrong' })).resolves.toBe(false)
    })

    it('uses avatio-verify- prefix, preserves source metadata, and locks out after 5 failed attempts', async () => {
        ctx.sqlite.exec(`
            INSERT INTO publishers (id) VALUES ('pub-existing');
            INSERT INTO publisher_sources (id, publisher_id, provider_key, external_id, canonical_url, name, metadata)
            VALUES ('ps-existing', 'pub-existing', 'first', 'same-id', 'https://first.example/old', 'Old', '{"kept":true}');
        `)
        const providers = registry()
        const now = new Date('2026-08-30T00:00:00Z')
        const created = await createPublisherVerificationChallenge({
            userId: 'user',
            url: new URL('https://first.example/item'),
            repository,
            providers,
            now,
        })
        expect(created.code).toMatch(/^avatio-verify-[a-f0-9]{32}$/)
        const storedSource = await repository.upsertSource({
            providerKey: 'first',
            externalId: 'same-id',
            canonicalUrl: 'https://first.example/item',
            name: 'Updated',
            image: null,
            providerVerified: false,
            metadata: {},
        })
        expect(storedSource.metadata).toEqual({ kept: true })

        for (let i = 0; i < 4; i++) {
            await expect(
                verifyPublisherVerificationChallenge({
                    id: created.id,
                    userId: 'user',
                    url: new URL('https://first.example/item?proof=wrong'),
                    repository,
                    providers,
                    now,
                }),
            ).rejects.toMatchObject({ code: 'proof-not-found' })
        }
        await expect(
            verifyPublisherVerificationChallenge({
                id: created.id,
                userId: 'user',
                url: new URL('https://first.example/item?proof=wrong'),
                repository,
                providers,
                now,
            }),
        ).rejects.toMatchObject({ code: 'proof-not-found' })
        await expect(
            verifyPublisherVerificationChallenge({
                id: created.id,
                userId: 'user',
                url: new URL(`https://first.example/item?proof=${created.code}`),
                repository,
                providers,
                now,
            }),
        ).rejects.toMatchObject({ code: 'challenge-not-found' })
    })
})
