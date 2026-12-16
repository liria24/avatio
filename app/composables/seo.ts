interface Args {
    title?: string
    titleTemplate?: string
    description?: string
    image?: string
    type?: 'website' | 'article'
    twitterCard?: 'summary' | 'summary_large_image'
    schemaOrg?: {
        webSite?: boolean
        webPage?: {
            datePublished?: string | Date
            dateModified?: string | Date
            author?: { username: string; name: string; description?: string; image?: string }
            breadcrumb?: { name: string; item: string }[]
        }
        image?: boolean | { url: string }
        person?: { image?: string; sameAs?: string[] }
    }
}

export const useSeo = ({
    title,
    titleTemplate,
    description,
    image,
    type,
    twitterCard,
    schemaOrg,
}: Args) => {
    const config = useRuntimeConfig()
    const route = useRoute()
    const { localeProperties } = useI18n()
    const routeBaseName = useRouteBaseName()
    const ogImage = image
        ? image.startsWith('/')
            ? `${config.public.siteUrl}${image}`
            : image
        : undefined

    useSeoMeta({
        title,
        ogTitle: title,
        titleTemplate,
        description,
        ogDescription: description,
        twitterTitle: title,
        twitterDescription: description,
        twitterCard: twitterCard || 'summary',
        ...(ogImage && { ogImage, twitterImage: ogImage }),
    })
    useHead({
        meta: [
            {
                property: 'og:type',
                content: type || (routeBaseName(route) === 'index' ? 'website' : 'article'),
            },
        ],
        link: [{ rel: 'icon', href: '/favicon.ico' }],
    })

    if (!schemaOrg) return
    const inLanguage = localeProperties.value.language
    const wp = schemaOrg.webPage
    useSchemaOrg(
        [
            schemaOrg.webSite &&
                defineWebSite({
                    name: title,
                    description,
                    inLanguage,
                    potentialAction: defineSearchAction({
                        target: '/search?q={search_term_string}',
                    }),
                }),
            wp &&
                defineWebPage({
                    name: title,
                    description,
                    datePublished: wp.datePublished,
                    dateModified: wp.dateModified,
                    author: wp.author
                        ? definePerson({
                              url: `/@${wp.author.username}`,
                              name: wp.author.name,
                              description: wp.author.description,
                              image: wp.author.image,
                          })
                        : undefined,
                    breadcrumb: wp.breadcrumb
                        ? defineBreadcrumb({ itemListElement: wp.breadcrumb })
                        : undefined,
                    primaryImageOfPage: ogImage,
                    inLanguage,
                }),
            schemaOrg.image &&
                defineImage({
                    url: typeof schemaOrg.image === 'boolean' ? ogImage : schemaOrg.image.url,
                    description,
                }),
            schemaOrg.person &&
                definePerson({
                    name: title,
                    description,
                    image: schemaOrg.person.image || ogImage,
                    sameAs: schemaOrg.person.sameAs,
                }),
        ].filter((x): x is Exclude<typeof x, false | undefined> => Boolean(x)),
    )
}
