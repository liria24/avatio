import type { EmailDestinations, EmailReplyMessageBuilder } from '@cloudflare/workers-types'
import { createError } from 'nitro/h3'

export type SendEmailInput = Omit<EmailReplyMessageBuilder, 'from'> & {
    from?: EmailReplyMessageBuilder['from']
    to: NonNullable<EmailDestinations['to']>
    cc?: EmailDestinations['cc']
    bcc?: EmailDestinations['bcc']
}

export const getEmailFromAddress = () =>
    import.meta.dev ? 'avatio@localhost' : getRuntimeStageConfig().emailFrom

export const sendEmail = async (input: SendEmailInput) => {
    const config = getRuntimeStageConfig()
    const allowed = config.emailAllowedRecipients
    if (!import.meta.dev && allowed) {
        const recipients = [input.to, input.cc, input.bcc].flatMap((v) =>
            v === undefined ? [] : Array.isArray(v) ? v : [v],
        )
        if (
            recipients.some(
                (a) =>
                    !allowed.includes((typeof a === 'string' ? a : a.email).trim().toLowerCase()),
            )
        )
            throw createError({
                statusCode: 403,
                statusMessage: 'Email recipient is not allowed in development.',
            })
    }
    const message = {
        ...input,
        from: input.from ?? getEmailFromAddress(),
        subject: import.meta.dev ? input.subject : `${config.emailSubjectPrefix}${input.subject}`,
    }
    if (import.meta.dev) return (await import('./local')).saveLocalEmail(message)
    const binding = getRuntimeEnv().EMAIL
    if (!binding || typeof binding.send !== 'function')
        throw new Error('Cloudflare Email binding EMAIL is unavailable in this environment.')
    return binding.send(message)
}
