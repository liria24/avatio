import type { BetterAuthPlugin } from 'better-auth'
import type { BetterAuthOptions } from 'better-auth/minimal'
import { admin, multiSession, username } from 'better-auth/plugins'

import { authAdditionalFields } from '../../shared/utils/authAdditionalFields'
import {
    RATE_LIMIT_DEFAULT,
    RATE_LIMIT_SESSION,
    RATE_LIMIT_SIGNIN,
    RATE_LIMIT_WINDOW,
} from '../../shared/utils/constants'
import {
    type AvatioAuthPluginRuntime,
    createAvatioFeedbackPlugin,
    createAvatioNotificationPlugin,
} from './authPlugins'

const definePlugins = <T extends BetterAuthPlugin[]>(...plugins: T): T => plugins

export const createAuthPlugins = (runtime?: AvatioAuthPluginRuntime) =>
    definePlugins(
        username({
            minUsernameLength: 3,
            maxUsernameLength: 64,
            usernameValidator: (u) => /^[a-zA-Z0-9_-]+$/.test(u),
        }),
        admin(),
        multiSession(),
        createAvatioNotificationPlugin(),
        createAvatioFeedbackPlugin(runtime),
    )

export const authSchemaOptions = {
    advanced: { database: { joins: true } },
    account: { fields: { accountId: 'providerAccountId' } },
    user: { additionalFields: authAdditionalFields },
    plugins: createAuthPlugins(),
    rateLimit: {
        enabled: true,
        window: RATE_LIMIT_WINDOW,
        max: RATE_LIMIT_DEFAULT,
        customRules: {
            '/sign-in/social': { window: RATE_LIMIT_WINDOW, max: RATE_LIMIT_SIGNIN },
            '/get-session': { window: RATE_LIMIT_WINDOW, max: RATE_LIMIT_SESSION },
        },
        storage: 'database',
    },
} satisfies BetterAuthOptions

export type AvatioAuth = { options: typeof authSchemaOptions }
