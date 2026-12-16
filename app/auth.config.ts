import { defineClientAuth } from '@nuxtjs/better-auth/config'
import {
    inferAdditionalFields,
    multiSessionClient,
    usernameClient,
} from 'better-auth/client/plugins'
import { feedbackClient } from 'better-feedback/client'
import { notificationClient } from 'better-notif/client'
import type { AvatioAuth } from '~~/server/utils/authSchemaOptions'

const clientAdditionalFields = {
    bio: { type: 'string', required: false },
    links: { type: 'string[]', required: false },
    lastAgreedToTerms: { type: 'date', required: false },
} as const

export default defineClientAuth({
    plugins: [
        usernameClient(),
        multiSessionClient(),
        inferAdditionalFields({ user: clientAdditionalFields }),
        notificationClient<AvatioAuth>({
            defaultQuery: { limit: 50, archived: 'unarchived' },
        }),
        feedbackClient<AvatioAuth>(),
    ],
})
