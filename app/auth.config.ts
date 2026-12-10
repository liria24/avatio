import { defineClientAuth } from '@nuxtjs/better-auth/config'
import {
    adminClient,
    inferAdditionalFields,
    multiSessionClient,
    usernameClient,
} from 'better-auth/client/plugins'

const clientAdditionalFields = {
    bio: { type: 'string', required: false },
    links: { type: 'string[]', required: false },
    lastAgreedToTerms: { type: 'date', required: false },
} as const

export default defineClientAuth({
    plugins: [
        usernameClient(),
        adminClient(),
        multiSessionClient(),
        inferAdditionalFields({ user: clientAdditionalFields }),
    ],
})
