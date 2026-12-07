import type { H3Event } from 'nitro/h3'

import type { SitemapUrlInput } from '#sitemap/types'

export default defineSitemapEventHandler(async (event: H3Event) => {
    const db = useDB()
    const [setups, users] = await Promise.all([
        db.query.setups.findMany({
            where: {
                hidAt: { isNull: true },
                public: { eq: true },
                user: { OR: [{ banned: { eq: false } }, { banned: { isNull: true } }] },
            },
            columns: { id: true, updatedAt: true },
            with: {
                images: {
                    orderBy: { position: 'asc' },
                    columns: { id: true, stableId: true, position: true, objectKey: true },
                },
            },
        }),
        db.query.users.findMany({
            where: { banned: { OR: [{ eq: false }, { isNull: true }] }, setups: true },
            columns: { updatedAt: true, image: true, username: true },
        }),
    ])

    const storage = setups.some((s) => s.images?.length) ? useServerFiles() : undefined
    applyPublicEdgeCache(event, [EDGE_CACHE_TAGS.setups, EDGE_CACHE_TAGS.users])
    return [
        ...(await Promise.all(
            setups.map(async (s): Promise<SitemapUrlInput> => ({
                loc: getSetupPath(s.id),
                lastmod: s.updatedAt,
                images: s.images?.length
                    ? (await withSetupImageUrls(s.images, storage)).map((i) => ({ loc: i.url }))
                    : undefined,
                _i18nTransform: true,
            })),
        )),
        ...users.map((u): SitemapUrlInput => ({
            loc: `/@${u.username}`,
            lastmod: u.updatedAt,
            images: u.image ? [{ loc: u.image }] : undefined,
            _i18nTransform: true,
        })),
    ]
})
