import { drizzleAdapter } from '@better-auth/drizzle-adapter/relations-v2'
import { betterAuth } from 'better-auth/minimal'
import { testUtils } from 'better-auth/plugins'

import * as schema from '../../database/schema'
import type { AvatioAuthPluginRuntime } from '../../server/utils/authPlugins'
import { authSchemaOptions, createAuthPlugins } from '../../server/utils/authSchemaOptions'
import type { AppDatabase } from '../../server/utils/database'

/** Privileged fixtures live only in tests; application HTTP requests use the real auth config. */
export const createTestAuth = (
    database: Parameters<typeof drizzleAdapter>[0],
    secret: string,
    baseURL = 'http://localhost:3000',
    pluginRuntime?: AvatioAuthPluginRuntime,
) =>
    betterAuth({
        ...authSchemaOptions,
        baseURL,
        secret,
        database: drizzleAdapter(database, { provider: 'sqlite', schema, usePlural: true }),
        emailAndPassword: { enabled: true },
        advanced: { ...authSchemaOptions.advanced, useSecureCookies: false },
        plugins: [
            ...createAuthPlugins({
                getDb: () => database as unknown as AppDatabase,
                getEvent: () => null,
                fingerprintSecret: secret,
                skipRateLimit: true,
                skipLegalCheck: true,
                ...pluginRuntime,
            }),
            testUtils(),
        ],
    })
