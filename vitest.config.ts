import { resolve } from 'node:path'

import { loadEnv } from 'vite-plus'
import { defineConfig } from 'vitest/config'

const env = loadEnv('test', process.cwd(), '')
const selectedProjects = process.argv.flatMap((arg, index, args) =>
    arg === '--project'
        ? [args[index + 1] ?? '']
        : arg.startsWith('--project=')
          ? [arg.slice('--project='.length)]
          : [],
)
const needsNuxt = selectedProjects.length === 0 || selectedProjects.includes('nuxt')

const rootAliases = {
    '@@': process.cwd(),
    '~~': process.cwd(),
    '#shared': resolve(process.cwd(), 'shared'),
}

const nodeProject = (
    name: string,
    include: string[],
    extra: Record<string, unknown> = {},
    withAliases = true,
) => ({
    extends: false as const,
    ...(withAliases ? { resolve: { alias: rootAliases } } : {}),
    test: { name, include, environment: 'node' as const, globals: true, env, ...extra },
})

export default defineConfig({
    test: {
        projects: [
            nodeProject('unit', ['test/unit/**/*.{test,spec}.ts'], {
                setupFiles: ['./test/unitSetup.ts'],
            }),
            nodeProject('integration', ['test/integration/**/*.{test,spec}.ts'], {
                setupFiles: ['./test/setup.ts'],
            }),
            nodeProject('cloudflare', ['test/cloudflare/*.{test,spec}.ts'], {
                fileParallelism: false,
                hookTimeout: 120_000,
                testTimeout: 30_000,
            }),
            nodeProject(
                'http',
                ['test/http/*.{test,spec}.ts'],
                {
                    sequence: { groupOrder: 3 },
                    fileParallelism: false,
                    hookTimeout: 120_000,
                    testTimeout: 30_000,
                },
                false,
            ),
            ...(needsNuxt
                ? [
                      await (
                          await import('@nuxt/test-utils/config')
                      ).defineVitestProject({
                          test: {
                              name: 'nuxt',
                              sequence: { groupOrder: 2 },
                              include: ['test/nuxt/*.{test,spec}.ts'],
                              environment: 'nuxt',
                              environmentOptions: {
                                  nuxt: { overrides: { ogImage: { enabled: false } } },
                              },
                              globals: true,
                              env,
                          },
                      }),
                  ]
                : []),
        ],
    },
})
