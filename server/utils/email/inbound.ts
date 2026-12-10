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

const firstMailbox = (address: Address | undefined) =>
    !address ? null : Array.isArray(address.group) ? (address.group[0] ?? null) : address

const formatAddressList = (addresses: Address[] | undefined, fallback: string) =>
    addresses
        ?.flatMap((a) => (Array.isArray(a.group) ? a.group : [a]))
        .map((a) => a.address)
        .filter(Boolean)
        .join(', ') || fallback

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
    email.attachments.map((a) => ({
        filename: a.filename,
        size: typeof a.content === 'string' ? a.content.length : a.content.byteLength,
        type: a.mimeType,
        disposition:
            a.disposition === 'inline'
                ? 'inline'
                : a.disposition === 'attachment'
                  ? 'attachment'
                  : null,
        contentId: a.contentId,
    }))

export const parseInboundEmail = async (input: InboundEmailInput): Promise<EmailInsert> => {
    const parsed = await new PostalMime({ attachmentEncoding: 'arraybuffer' }).parse(
        new Uint8Array(input.raw),
    )
    const from = firstMailbox(parsed.from)
    const html = parsed.html ? sanitizeEmailHtml(parsed.html).trim() : null
    const text = parsed.text?.trim() || null
    const fallbackId = [
        'cloudflare',
        input.from,
        input.to,
        parsed.date ?? input.headers.get('date') ?? '',
        input.rawSize,
        parsed.subject ?? input.headers.get('subject') ?? '',
    ].join(':')

    return {
        messageId: parsed.messageId ?? input.headers.get('message-id') ?? fallbackId,
        subject: parsed.subject ?? input.headers.get('subject'),
        fromAddress: from?.address || input.from,
        fromName: from?.name || null,
        toAddress: formatAddressList(parsed.to, input.to),
        snippet: buildEmailSnippet(text ?? undefined, html ?? undefined),
        textBody: text,
        htmlBody: html,
        attachments: mapAttachments(parsed),
        rawSize: input.rawSize,
        receivedAt: parsed.date ? new Date(parsed.date) : (input.receivedAt ?? new Date()),
    }
}
