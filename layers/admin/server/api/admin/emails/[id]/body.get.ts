import { z } from 'zod'

const params = z.object({ id: z.coerce.number() })

export default adminEventHandler(async ({ db }) => {
    const { id } = await validateParams(params)
    const email = await db.query.emails.findFirst({ where: { id: { eq: id } } })
    if (!email) throw serverError.notFound()
    return {
        text: email.textBody,
        html: email.htmlBody ? sanitizeEmailHtml(email.htmlBody) : null,
        attachments: email.attachments,
    }
})
