import { z } from 'zod'

const params = z.object({ id: z.coerce.number() })
const body = z.object({ text: z.string().trim().min(1).max(10000) })

export default adminEventHandler(async ({ db }) => {
    const [{ id }, { text }] = await Promise.all([validateParams(params), validateBody(body)])
    const email = await db.query.emails.findFirst({ where: { id: { eq: id } } })
    if (!email) throw serverError.notFound()
    const from = getEmailFromAddress()
    const subject = email.subject || '(no subject)'
    await sendEmail({
        to: email.fromAddress,
        from,
        replyTo: from,
        subject: subject.toLowerCase().startsWith('re:') ? subject : `Re: ${subject}`,
        text,
        headers: { 'In-Reply-To': email.messageId, References: email.messageId },
    })
    return { ok: true }
})
