import { z } from 'zod'

import { contentConfig } from '#avatio/content-config'

const querySchema = z.object({
    locale: z
        .string()
        .refine((v) => contentConfig.locales.includes(v))
        .default(contentConfig.fallbackLocale),
})

export default authedSessionEventHandler(
    async ({ db, event, session }) => {
        applyNoStoreCache(event)
        const { locale } = await validateQuery(querySchema)
        return getLegalStatus(db, session.user.id, await getCurrentLegalDocuments(event, locale))
    },
    { rejectBannedUser: true, requireLegalAgreement: false },
)
