import { fileURLToPath } from 'node:url'

import { useNuxt } from '@nuxt/kit'
import type { NitroConfig } from 'nitro/types'
import { defineOrganization } from 'nuxt-schema-org/schema'
import type { RouteRuleConfig } from 'nuxt/schema'
import { withLeadingSlash, withoutTrailingSlash } from 'ufo'

import { getBuildEnvironment } from './config/build.ts'
import { getNitroCloudflareConfig } from './config/cloudflare.ts'
import { getLocalAuthSecret } from './config/localDevelopment.ts'
import {
    defaultI18nLocale,
    i18nRoutingStrategy,
    prefixedI18nLocales,
} from './shared/utils/i18nRouting.ts'

const buildEnvironment = getBuildEnvironment(process.env, process.env.NODE_ENV === 'development')
const {
    siteUrl: baseUrl,
    publicUrl,
    twitterAuthEnabled,
    emailPasswordAuthEnabled,
    imageBaseUrl,
} = buildEnvironment
const imageDomain = imageBaseUrl ? new URL(imageBaseUrl).hostname : undefined
const title = 'Avatio'
const description = 'アバター改変レシピの共有プラットフォーム'
const betterAuthRuntimePath = fileURLToPath(
    new URL('./server/shims/better-auth-minimal.ts', import.meta.url),
)

const normalizeRuntimeConfigForVitest = () => {
    if (!process.env.VITEST) return
    const nuxt = useNuxt()
    nuxt.options.runtimeConfig = JSON.parse(JSON.stringify(nuxt.options.runtimeConfig))
}

const baseRouteRules: Record<string, RouteRuleConfig> = {
    '/admin/**': { appLayout: 'dashboard', auth: { user: { role: 'admin' } } },
    '/login': { auth: { only: 'guest', redirectTo: '/' } },
    '/on-maintenance': { prerender: true },
    '/setup': { redirect: '/' },
    '/setup/edit': { redirect: '/setup/compose' },
    '/bookmarks': { redirect: '/?tab=bookmarked' },
    '/settings/shops': { redirect: '/settings/publishers' },
}

const routeRules: Record<string, RouteRuleConfig> = {
    ...baseRouteRules,
    ...Object.fromEntries(
        prefixedI18nLocales.flatMap((locale) =>
            Object.entries(baseRouteRules)
                .filter(([path]) => path !== '/api' && !path.startsWith('/api/'))
                .map(([path, config]) => [
                    withLeadingSlash(`${locale}${path}`),
                    {
                        ...config,
                        ...(typeof config.redirect === 'string'
                            ? { redirect: withLeadingSlash(`${locale}${config.redirect}`) }
                            : {}),
                        ...(typeof config.auth === 'object' &&
                        config.auth &&
                        'redirectTo' in config.auth &&
                        typeof config.auth.redirectTo === 'string'
                            ? {
                                  auth: {
                                      ...config.auth,
                                      redirectTo: withoutTrailingSlash(
                                          withLeadingSlash(`${locale}${config.auth.redirectTo}`),
                                      ),
                                  },
                              }
                            : {}),
                    },
                ]),
        ),
    ),
}

export default defineNuxtConfig({
    compatibilityDate: '2026-05-26',
    future: { compatibilityVersion: 5 },
    // The ownerWarning Vapor trial crashes in @comark/vue's VDOM-only slot transform.
    vue: { vapor: false },
    features: { inlineStyles: false },
    devtools: { timeline: { enabled: true } },
    devServer: { port: 3000 },

    hooks: {
        listen: (_server, listener) => {
            if (listener.address.port !== 3000)
                throw new Error(
                    'Port 3000 is already in use. Avatio local development requires it.',
                )
        },
        'modules:done': normalizeRuntimeConfigForVitest,
        'nitro:config': (config) => {
            // Better Auth populates this during modules:done. Clear it afterwards
            // so the Cloudflare secret binding remains authoritative at runtime.
            const isDev = useNuxt().options.dev
            if (config.runtimeConfig)
                config.runtimeConfig.betterAuthSecret = isDev ? getLocalAuthSecret() : ''
            if (isDev) {
                config.plugins ??= []
                config.plugins.unshift(
                    fileURLToPath(new URL('./server/dev/cloudflareProxy.ts', import.meta.url)),
                )
            }
        },
        'vite:extendConfig': normalizeRuntimeConfigForVitest,
    },

    modules: [
        '@avatio/nuxt',
        'insight-ts/nuxt',
        '@nuxtjs/better-auth',
        '@comark/vue',
        '@nuxt/ui',
        '@ui-sdk/vue',
        '@nuxt/image',
        '@nuxt/fonts',
        '@nuxt/scripts',
        '@nuxtjs/robots',
        '@nuxtjs/sitemap',
        'nuxt-link-checker',
        'nuxt-schema-org',
        'nuxt-og-image',
        'nuxt-seo-utils',
        '@nuxtjs/device',
        '@nuxtjs/i18n',
        '@vueuse/nuxt',
        'nuxt-files-sdk',
        ...(process.env.NODE_ENV === 'production' && !process.env.VITEST
            ? []
            : ['@nuxt/hints', '@nuxt/a11y', '@nuxt/test-utils/module', 'vite-doctor/nuxt']),
        ...(process.env.VITEST ? [] : ['@vite-pwa/nuxt']),
    ],

    uiSdk: { prefix: 'Ui' },
    css: ['~/assets/css/main.css'],

    vite: {
        vue: { features: { optionsAPI: false } },
        optimizeDeps: {
            // Nuxt module entries contain virtual imports that Vite's standalone scanner cannot resolve.
            noDiscovery: true,
            include: [
                // Lazy routes and overlays must not trigger a dependency reload during editing.
                '@unhead/schema-org/vue',
                'better-auth/client/plugins',
                'better-feedback/client',
                'better-notif/client',
                'nanostores',
                'zod',
                '@yeger/vue-masonry-wall',
                '@comark/vue',
                '@tanstack/vue-form',
                'cn',
                'canvas-confetti',
                '@nuxt/ui > prosemirror-state',
                '@nuxt/ui > prosemirror-transform',
                '@nuxt/ui > prosemirror-model',
                '@nuxt/ui > prosemirror-view',
                '@nuxt/ui > prosemirror-gapcursor',
            ],
        },
    },

    routeRules,

    nitro: {
        preset: 'cloudflare_module',
        // Local dev uses Node worker + wrangler getPlatformProxy so host fs (content/, .data/mail, files-sdk) and unstorage work cleanly.
        devServer: { runner: 'node-worker' },
        sourcemap: false,
        imports: { dirs: ['server/utils/**', 'layers/admin/server/utils/**'] },
        // The Cloudflare preset must retain native Node crypto for Better Auth.
        cloudflare: {
            nodeCompat: true,
            ...(process.env.STAGE && process.env.NODE_ENV !== 'development'
                ? {
                      deployConfig: true,
                      wrangler: getNitroCloudflareConfig(process.env.STAGE) as NonNullable<
                          NitroConfig['cloudflare']
                      >['wrangler'],
                  }
                : {}),
        },
        rollupConfig: {
            plugins: [
                {
                    name: 'avatio-better-auth-minimal',
                    resolveId: (id: string) =>
                        id === 'better-auth' ? betterAuthRuntimePath : null,
                },
            ],
        },
        // Workerd's console.createTask getter throws when Unenv and Hookable probe it at import time.
        alias: {
            'node:console': fileURLToPath(
                new URL('./server/shims/node-console.ts', import.meta.url),
            ),
        },
        replace: { 'console.createTask': 'undefined' },
        prerender: { crawlLinks: false },
        compressPublicAssets: true,
        experimental: { asyncContext: true, tasks: true, envExpansion: true },
    },

    typescript: {
        typeCheck: 'build',
        nodeTsConfig: {
            compilerOptions: {
                module: 'esnext',
                moduleResolution: 'bundler',
                erasableSyntaxOnly: false,
            },
        },
        tsConfig: { compilerOptions: { noUncheckedIndexedAccess: true } },
    },

    runtimeConfig: {
        // Deliberately too short to be accepted by Better Auth; Cloudflare binding replaces it at runtime.
        betterAuthSecret: '__runtime_binding_required__',
        public: { siteUrl: baseUrl, twitterAuthEnabled, emailPasswordAuthEnabled },
    },

    appConfig: { app: { site: baseUrl } },
    insight: { browser: false },

    auth: {
        redirects: { login: '/login', guest: '/' },
        preserveRedirect: true,
        redirectQueryKey: 'redirect',
        schema: { usePlural: true, casing: 'snake_case' },
    },

    site: { url: publicUrl, name: title, description, trailingSlash: false },

    app: {
        head: {
            htmlAttrs: { prefix: 'og: https://ogp.me/ns#' },
            title,
            meta: [
                { property: 'og:title', content: title },
                { property: 'og:description', content: description },
                { name: 'twitter:site', content: '@liria_24' },
                { name: 'twitter:card', content: 'summary_large_image' },
            ],
            link: [
                { rel: 'icon', href: '/favicon.ico', sizes: '100x100' },
                { rel: 'apple-touch-icon', href: '/pwa-192x192.png', sizes: '192x192' },
            ],
        },
    },

    fonts: {
        families: [
            {
                name: 'Geist',
                provider: 'google',
                preload: true,
                global: true,
                weights: [400, 500, 600, 700, 800],
            },
            { name: 'Geist Mono', provider: 'google', global: true, weights: [400, 600] },
            {
                name: 'Noto Sans JP',
                provider: 'google',
                global: true,
                weights: ['400 800'],
            },
        ],
    },

    i18n: {
        baseUrl: publicUrl,
        strategy: i18nRoutingStrategy,
        defaultLocale: defaultI18nLocale,
        detectBrowserLanguage: false,
        locales: [
            {
                code: 'en',
                language: 'en-US',
                name: 'English (US)',
                file: 'en-US.json',
                icon: 'twemoji:flag-united-states',
            },
            {
                code: 'ja',
                language: 'ja-JP',
                name: '日本語',
                file: 'ja-JP.json',
                icon: 'twemoji:flag-japan',
            },
        ],
        compilation: { strictMessage: false },
    },

    icon: {
        customCollections: [{ prefix: 'avatio', dir: './app/assets/icons' }],
        clientBundle: {
            icons: [
                'svg-spinners:ring-resize',
                'mingcute:search-line',
                'mingcute:add-line',
                'mingcute:close-line',
                'mingcute:check-line',
                'mingcute:bookmark-line',
                'mingcute:sun-fill',
                'mingcute:moon-fill',
                'mingcute:palette-fill',
                'mingcute:settings-1-fill',
                'mingcute:notification-fill',
                'mingcute:user-3-fill',
                'mingcute:group-2-fill',
                'mingcute:open-door-fill',
                'mingcute:chat-3-fill',
                'mingcute:share-2-fill',
                'mingcute:right-line',
                'mingcute:left-line',
                'mingcute:down-line',
                'mingcute:up-line',
                'mingcute:copy-2-fill',
                'mingcute:baby-fill',
                'mingcute:hair-fill',
                'mingcute:dress-fill',
                'mingcute:bowknot-fill',
                'mingcute:pic-fill',
                'mingcute:shadow-fill',
                'mingcute:tool-fill',
                'mingcute:package-2-fill',
                'fluent-color:code-block-24',
                'fluent-color:animal-paw-print-24',
                'fluent-color:chat-multiple-24',
                'fluent-color:ribbon-star-24',
                'fluent-color:building-store-24',
                'fluent-color:shield-24',
                'fluent-color:lightbulb-24',
                'twemoji:flag-united-states',
                'twemoji:flag-japan',
            ],
            scan: true,
            includeCustomCollections: true,
        },
    },

    $development: {
        runtimeConfig: { public: { emailPasswordAuthEnabled: true } },
        image: { provider: 'ipx', domains: ['localhost', '127.0.0.1'] },
    },

    image: {
        provider: 'cloudflare',
        cloudflare: { baseURL: publicUrl },
        screens: {
            xs: 320,
            sm: 640,
            md: 768,
            lg: 1024,
            xl: 1280,
            xxl: 1536,
            '2xl': 1536,
        },
        densities: [1],
        domains: [
            ...(imageDomain ? [imageDomain] : []),
            'booth.pximg.net',
            's2.booth.pm',
            'github.com',
            'avatars.githubusercontent.com',
        ],
    },

    ogImage: {
        defaults: {
            width: 1200,
            height: 630,
        },
    },

    pwa: {
        disable: import.meta.test,
        registerWebManifestInRouteRules: true,
        registerType: 'autoUpdate',
        manifest: {
            id: 'liria.avatio',
            name: title,
            short_name: title,
            description,
            theme_color: '#18181b',
            background_color: '#18181b',
            icons: [
                { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
                { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
                { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
                {
                    src: 'maskable-icon-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                },
            ],
        },
        generateSW: {
            globStrict: false,
            runtimeCaching: [
                {
                    urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                        cacheName: 'google-fonts-cache',
                        expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
                        cacheableResponse: { statuses: [0, 200] },
                    },
                },
            ],
        },
        devOptions: { enabled: false },
    },

    robots: { blockNonSeoBots: true, blockAiBots: true },
    sitemap: {
        sitemaps: true,
        exclude: [
            '/on-maintenance',
            '/admin/**',
            ...prefixedI18nLocales.flatMap((l) => [`/${l}/on-maintenance`, `/${l}/admin/**`]),
        ],
        sources: ['/api/__sitemap__/urls'],
    },

    schemaOrg: {
        defaults: !import.meta.test,
        identity: defineOrganization({
            name: 'Liria',
            description: 'Creation Circle by Liry24',
            logo: { url: 'https://liria.me/avatar.png?s=460', width: 460, height: 460 },
            url: 'https://liria.me',
            email: 'hello@liria.me',
            sameAs: ['https://x.com/liria_24', 'https://github.com/liria24'],
        }),
    },

    ui: { experimental: { componentDetection: true } },

    experimental: {
        typedPages: true,
        routeTypedFetch: true,
        strictRouteTypes: true,
        early404: true,
        extractSerializablePageMeta: true,
        payloadExtraction: 'client',
        // Authored content is fetched at runtime with locale/slug closure parameters.
        extractAsyncDataHandlers: false,
        crossOriginPrefetch: true,
        sharedPrerenderData: true,
        typescriptPlugin: true,
        inlineRouteRules: true,
        componentIslands: true,
        nitroAutoImports: true,
    },

    $production: {
        nitro: {
            scheduledTasks: {
                '0 22 * * *': ['job:report', 'job:cleanup'],
                '0 */6 * * *': ['job:sync-discord-admins'],
            },
        },
    },
})
