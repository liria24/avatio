import type { InferInsertModel } from 'drizzle-orm'
import PostalMime, { type Address, type Email as ParsedEmail } from 'postal-mime'
import type { emails } from '~~/database/schema'

type EmailInsert = InferInsertModel<typeof emails>

interface InboundEmailInput {
    from: string
    to: string
    headers: { get(name: string): string | null }
    raw: ArrayBuffer
    rawSize: number
    receivedAt?: Date
}

const MAX_SUBJECT_LENGTH = 500
const MAX_BODY_CHARS = 200 * 1024
const MAX_HEADER_LENGTH = 1000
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

const sanitizeHeaderText = (
    value: string | null | undefined,
    max = MAX_HEADER_LENGTH,
): string | null => {
    if (!value) return null
    const cleaned = stripControlChars(value).trim()
    return cleaned ? cleaned.slice(0, max) : null
}

const firstMailbox = (address: Address | undefined) =>
    !address ? null : Array.isArray(address.group) ? (address.group[0] ?? null) : address

const formatAddressList = (addresses: Address[] | undefined, fallback: string) =>
    sanitizeHeaderText(
        addresses
            ?.flatMap((a) => (Array.isArray(a.group) ? a.group : [a]))
            .map((a) => a.address)
            .filter(Boolean)
            .join(', ') || fallback,
        500,
    ) ?? 'unknown'

const buildEmailSnippet = (text?: string, html?: string) =>
    (
        text?.trim() ||
        (html
            ? html
                  .replace(/<[^>]+>/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim()
            : '')
    ).slice(0, 150) || null

const mapAttachments = (email: ParsedEmail): EmailAttachmentMetadata[] =>
    email.attachments.slice(0, 50).map((a) => ({
        filename: sanitizeHeaderText(a.filename, 255),
        size: typeof a.content === 'string' ? a.content.length : a.content.byteLength,
        type: sanitizeHeaderText(a.mimeType, 128) ?? 'application/octet-stream',
        disposition:
            a.disposition === 'inline'
                ? 'inline'
                : a.disposition === 'attachment'
                  ? 'attachment'
                  : null,
        contentId: sanitizeHeaderText(a.contentId, 255) ?? undefined,
    }))

const buildFallbackMessageId = async (input: InboundEmailInput, subject: string | null) => {
    const rawHashInput = new TextEncoder().encode(
        [
            input.from,
            input.to,
            input.headers.get('date') ?? '',
            String(input.rawSize),
            subject ?? '',
        ].join('\0'),
    )
    const digest = await crypto.subtle.digest('SHA-256', rawHashInput)
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
    return `<fallback-${hex.slice(0, 32)}@avatio.local>`
}

export const parseInboundEmail = async (input: InboundEmailInput): Promise<EmailInsert> => {
    const parsed = await new PostalMime({ attachmentEncoding: 'arraybuffer' }).parse(
        new Uint8Array(input.raw),
    )
    const from = firstMailbox(parsed.from)
    const html = parsed.html ? sanitizeEmailHtml(parsed.html).trim().slice(0, MAX_BODY_CHARS) : null
    const text = parsed.text?.trim().slice(0, MAX_BODY_CHARS) || null
    const subject = sanitizeHeaderText(
        parsed.subject ?? input.headers.get('subject'),
        MAX_SUBJECT_LENGTH,
    )
    const candidateId = sanitizeHeaderText(parsed.messageId ?? input.headers.get('message-id'), 255)
    const messageId =
        candidateId && RFC5322_MSG_ID_RE.test(candidateId)
            ? candidateId
            : await buildFallbackMessageId(input, subject)

    return {
        messageId,
        subject,
        fromAddress: sanitizeHeaderText(from?.address || input.from, 320) ?? 'unknown',
        fromName: sanitizeHeaderText(from?.name, 200),
        envelopeFrom: sanitizeHeaderText(input.from, 320),
        authResults: sanitizeHeaderText(input.headers.get('authentication-results')),
        toAddress: formatAddressList(parsed.to, input.to),
        snippet: buildEmailSnippet(text ?? undefined, html ?? undefined),
        textBody: text,
        htmlBody: html,
        attachments: mapAttachments(parsed),
        rawSize: input.rawSize,
        receivedAt: input.receivedAt ?? new Date(),
    }
}
