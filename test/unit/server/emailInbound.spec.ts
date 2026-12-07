import { describe, expect, it } from 'vite-plus/test'

import { parseInboundEmail } from '../../../server/utils/email/inbound'

const parse = (headers: string[], body: string) => {
    const bytes = new TextEncoder().encode(`${headers.join('\n')}\n\n${body}`)
    const raw = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    return parseInboundEmail({
        from: 'sender@example.com',
        to: 'hello@avatio.me',
        headers: new Headers(),
        raw,
        rawSize: raw.byteLength,
    })
}
const base = (subject: string, extra: string[] = [], contentType = 'text/plain; charset=utf-8') => [
    'From: sender@example.com',
    'To: hello@avatio.me',
    `Subject: ${subject}`,
    ...extra,
    `Content-Type: ${contentType}`,
]

describe('emailInbound', () => {
    it('parses plain text email metadata and body', async () => {
        const row = await parse(
            [
                'From: "Sender" <sender@example.com>',
                'To: hello@avatio.me',
                'Subject: Hello',
                'Date: Tue, 27 Aug 2024 15:49:44 +0000',
                'Message-ID: <plain-1@example.com>',
                'Content-Type: text/plain; charset=utf-8',
            ],
            'Hello from text.',
        )
        expect(row).toMatchObject({
            messageId: '<plain-1@example.com>',
            subject: 'Hello',
            fromAddress: 'sender@example.com',
            fromName: 'Sender',
            toAddress: 'hello@avatio.me',
            snippet: 'Hello from text.',
            textBody: 'Hello from text.',
            htmlBody: null,
        })
        expect(row.rawSize).toBeGreaterThan(0)
    })

    it.each([
        [
            'strips scripts and derives snippet',
            '<p>Hello <strong>HTML</strong></p><script>alert("x")</script>',
            '<p>Hello <strong>HTML</strong></p>',
            'Hello HTML',
        ],
        [
            'removes remote images',
            '<p>Hello</p><img src="https://tracker.example.com/pixel.png" alt="pixel"><a href="https://example.com">safe</a>',
            '<p>Hello</p><a href="https://example.com">safe</a>',
            undefined,
        ],
    ])('sanitizes html body (%s)', async (_, html, expectedHtml, expectedSnippet) => {
        const row = await parse(
            base('HTML', ['Message-ID: <html@example.com>'], 'text/html; charset=utf-8'),
            html,
        )
        expect(row.htmlBody).toBe(expectedHtml)
        if (expectedSnippet) expect(row.snippet).toBe(expectedSnippet)
    })

    it('decodes encoded subjects', async () => {
        const row = await parse(
            base('=?UTF-8?B?44GT44KT44Gr44Gh44Gv?=', ['Message-ID: <encoded-1@example.com>']),
            'Body',
        )
        expect(row.subject).toBe('こんにちは')
    })

    it.each([
        ['attachment', 'attachment'],
        ['inline', 'inline'],
        ['x-custom', null],
    ])(
        'stores %s attachment metadata without attachment content',
        async (disposition, expectedDisposition) => {
            const row = await parse(
                base(
                    'Attachment',
                    ['Message-ID: <attachment-1@example.com>', 'MIME-Version: 1.0'],
                    'multipart/mixed; boundary="b"',
                ),
                `--b\nContent-Type: text/plain; charset=utf-8\n\nSee attached.\n--b\nContent-Type: application/octet-stream; name="note.txt"\nContent-Disposition: ${disposition}; filename="note.txt"\nContent-Transfer-Encoding: base64\n\nSGVsbG8=\n--b--`,
            )
            expect(row.attachments).toEqual([
                {
                    filename: 'note.txt',
                    size: 5,
                    type: 'application/octet-stream',
                    disposition: expectedDisposition,
                    contentId: undefined,
                },
            ])
        },
    )

    it('builds a deterministic fallback message id for duplicate handling', async () => {
        const headers = base('No message id', ['Date: Tue, 27 Aug 2024 15:49:44 +0000'])
        const [first, second] = await Promise.all([parse(headers, 'Body'), parse(headers, 'Body')])
        expect(first.messageId).toBe(second.messageId)
        expect(first.messageId).toContain('cloudflare:sender@example.com:hello@avatio.me')
    })
})
