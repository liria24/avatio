import { legalAcceptanceInputSchema } from '@avatio/core/legal'
import { z } from 'zod'

import { contentConfig } from '#avatio/content-config'

const bodySchema = z.object({
    locale: z.string().refine((v) => contentConfig.locales.includes(v)),
    documents: z
        .array(legalAcceptanceInputSchema)
        .min(1)
        .max(2)
        .refine((values) => new Set(values.map((v) => v.document)).size === values.length),
})

export default authedSessionEventHandler(
    async ({ db, event, session }) => {
        applyNoStoreCache(event)
        const { locale, documents } = await validateBody(bodySchema, { sanitize: true })
        return acceptLegalDocuments(
            db,
            session.user.id,
            await getCurrentLegalDocuments(event, locale),
            documents,
        )
    },
    { rejectBannedUser: true, requireLegalAgreement: false },
)
