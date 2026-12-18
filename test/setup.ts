import { useServerFiles } from 'nuxt-files-sdk/runtime'

import { requireAdminSession } from '../layers/admin/server/utils/session'
import createAuditLog from '../server/utils/createAuditLog'
import { searchText } from '../server/utils/database'
import {
    isDiscordNotificationsEnabled,
    isDiscordOAuthConfigured,
    listActiveDiscordAdmins,
    sendLiriaNotification,
    syncDiscordAdmins,
    syncDiscordAdminsSafe,
    truncateRunes,
} from '../server/utils/discord'
import { sanitizeEmailHtml } from '../server/utils/email/sanitizeHtml'
import { serverError } from '../server/utils/error'
import { assertSessionNotBanned } from '../server/utils/eventHandler'
import {
    createCacheInvalidator,
    getCacheInvalidator,
    getFeatureFlags,
} from '../server/utils/infrastructure'
import { createPagination } from '../server/utils/pagination'
import {
    getRuntimeEnv,
    getRuntimeEnvString,
    getRuntimeStageConfig,
} from '../server/utils/runtimeEnv'
import { authAdditionalFields } from '../shared/utils/authAdditionalFields'
import { hasBetterAuthSessionCookie } from '../shared/utils/authCookie'
import * as constants from '../shared/utils/constants'
import { prefixedI18nLocales } from '../shared/utils/i18nRouting'
import { httpUrlSchema, isSafeHttpUrl, isSafeInternalRedirect } from '../shared/utils/url'

Object.assign(globalThis, constants, {
    assertSessionNotBanned,
    authAdditionalFields,
    createAuditLog,
    createCacheInvalidator,
    createPagination,
    getCacheInvalidator,
    getFeatureFlags,
    getRuntimeEnv,
    getRuntimeEnvString,
    getRuntimeStageConfig,
    hasBetterAuthSessionCookie,
    httpUrlSchema,
    isSafeHttpUrl,
    isSafeInternalRedirect,
    isDiscordNotificationsEnabled,
    isDiscordOAuthConfigured,
    listActiveDiscordAdmins,
    prefixedI18nLocales,
    requireAdminSession,
    sanitizeEmailHtml,
    searchText,
    sendLiriaNotification,
    serverError,
    syncDiscordAdmins,
    syncDiscordAdminsSafe,
    truncateRunes,
    useServerFiles,
})
