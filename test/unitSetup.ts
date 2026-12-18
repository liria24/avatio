import { useDebounceFn, useManualRefHistory } from '@vueuse/core'
import { useServerFiles } from 'nuxt-files-sdk/runtime'
import {
    computed,
    getCurrentScope,
    nextTick,
    onScopeDispose,
    reactive,
    ref,
    shallowRef,
    toValue,
    watch,
} from 'vue'

import { useItemCategory } from '../app/composables/itemCategory'
import { useSetupComposeEntries } from '../app/composables/setupComposeEntries'
import { useSetupComposeForm } from '../app/composables/setupComposeForm'
import { useSetupComposeImages } from '../app/composables/setupComposeImages'
import { useSetupComposeMetadata } from '../app/composables/setupComposeMetadata'
import { useSetupComposePoints } from '../app/composables/setupComposePoints'
import { useSetupDraftController } from '../app/composables/setupDraftController'
import { useSetupPointHistory } from '../app/composables/setupPointHistory'
import * as setupComposePayload from '../app/utils/setupComposePayload'
import * as setupDraftRecovery from '../app/utils/setupDraftRecovery'
import * as setupDraftWriter from '../app/utils/setupDraftWriter'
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
import * as setupPoints from '../shared/utils/setupPoints'
import { httpUrlSchema, isSafeHttpUrl, isSafeInternalRedirect } from '../shared/utils/url'

Object.assign(
    globalThis,
    constants,
    setupPoints,
    setupComposePayload,
    setupDraftRecovery,
    setupDraftWriter,
    {
        authAdditionalFields,
        computed,
        createCacheInvalidator,
        createPagination,
        getCacheInvalidator,
        getCurrentScope,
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
        nextTick,
        onScopeDispose,
        prefixedI18nLocales,
        reactive,
        ref,
        sanitizeEmailHtml,
        sendLiriaNotification,
        serverError,
        shallowRef,
        syncDiscordAdmins,
        syncDiscordAdminsSafe,
        toValue,
        truncateRunes,
        useDebounceFn,
        useItemCategory,
        useManualRefHistory,
        useServerFiles,
        useSetupComposeEntries,
        useSetupComposeForm,
        useSetupComposeImages,
        useSetupComposeMetadata,
        useSetupComposePoints,
        useSetupDraftController,
        useSetupPointHistory,
        watch,
    },
)
