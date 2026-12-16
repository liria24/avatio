import { z } from 'zod'

const params = z.object({ id: z.coerce.number() })
const body = z.object({
    text: z.string().trim().min(1).max(10000),
    confirmSpoofedSender: z.boolean().optional(),
})
const SIMPLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const RFC5322_MSG_ID_RE = /^<[^<>\s@]+@[^<>\s@]+>$/

const stripControlChars = (value: string): string => {
    let out = ''
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i)
        if (code <= 0x1f || code === 0x7f) continue
        out += value[i]
    }
    return out
}

export default adminEventHandler(async ({ db, session }) => {
    const [{ id }, { text, confirmSpoofedSender }] = await Promise.all([
        validateParams(params),
        validateBody(body),
    ])
    const email = await db.query.emails.findFirst({ where: { id: { eq: id } } })
    if (!email) throw serverError.notFound()

    const to = stripControlChars(email.fromAddress).trim()
    if (!SIMPLE_EMAIL_RE.test(to))
        throw serverError.badRequest({ responseMessage: 'Invalid reply recipient address.' })

    const envelope = email.envelopeFrom ? stripControlChars(email.envelopeFrom).trim() : null
    if (envelope && envelope.toLowerCase() !== to.toLowerCase() && !confirmSpoofedSender) {
        throw serverError.badRequest({
            responseMessage:
                'Envelope sender does not match From header. Explicit confirmation is required to reply.',
        })
    }

    const from = getEmailFromAddress()
    const rawSubject = stripControlChars(email.subject || '(no subject)')
        .trim()
        .slice(0, 200)
    const subject = rawSubject.toLowerCase().startsWith('re:') ? rawSubject : `Re: ${rawSubject}`
    const safeMsgId = stripControlChars(email.messageId).trim()
    const replyHeaders = RFC5322_MSG_ID_RE.test(safeMsgId)
        ? { 'In-Reply-To': safeMsgId, References: safeMsgId }
        : undefined

    await sendEmail({
        to,
        from,
        replyTo: from,
        subject,
        text,
        ...(replyHeaders ? { headers: replyHeaders } : {}),
    })
    await createAuditLog(db, {
        userId: session.user.id,
        action: 'email_reply',
        targetType: 'email',
        targetId: String(id),
        details: JSON.stringify({ to }),
    })
    return { ok: true }
})
