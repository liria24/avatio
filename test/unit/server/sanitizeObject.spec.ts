import { describe, expect, it } from 'vite-plus/test'

import sanitizeObject from '../../../server/utils/sanitizeObject'

describe('sanitizeObject', () => {
    it.each<[string, string, string]>([
        ['strips <script> tags', '<script>alert("xss")</script>', ''],
        ['preserves allowed <p> tag', '<p>Hello</p>', '<p>Hello</p>'],
        [
            'preserves <a> with safe href',
            '<a href="https://example.com">link</a>',
            '<a href="https://example.com">link</a>',
        ],
        [
            'preserves <img> with safe src',
            '<img src="https://example.com/img.png">',
            '<img src="https://example.com/img.png" />',
        ],
        ['strips javascript: href', '<a href="javascript:alert()">xss</a>', '<a>xss</a>'],
        ['strips onclick attribute', '<p onclick="alert()">click</p>', '<p>click</p>'],
        [
            'strips disallowed tags, preserves text',
            '<div><marquee>hello</marquee></div>',
            '<div>hello</div>',
        ],
        ['preserves plain text', 'plain text', 'plain text'],
    ])('%s', (_label, input, expected) => {
        expect(sanitizeObject(input).replace(/\s*\/>$/, '>')).toBe(expected.replace(/\s*\/>$/, '>'))
    })

    it('sanitizes nested objects/arrays, preserves primitives, and drops prototype-pollution keys', () => {
        expect(sanitizeObject({ text: '<script>xss</script>', safe: '<p>ok</p>' })).toEqual({
            text: '',
            safe: '<p>ok</p>',
        })
        expect(sanitizeObject(['<script>xss</script>', '<p>ok</p>'])).toEqual(['', '<p>ok</p>'])
        expect([sanitizeObject(42), sanitizeObject(true), sanitizeObject(null)]).toEqual([
            42,
            true,
            null,
        ])
        const input = JSON.parse(
            '{"__proto__":{"polluted":true},"constructor":{"polluted":true},"prototype":{"polluted":true},"safe":"<p>ok</p>","nested":{"__proto__":{"polluted":true},"constructor":{"polluted":true},"prototype":{"polluted":true},"safe":"<script>xss</script>text"},"array":[{"__proto__":{"polluted":true},"constructor":{"polluted":true},"prototype":{"polluted":true},"safe":"value"}]}',
        )
        expect(sanitizeObject(input)).toEqual({
            safe: '<p>ok</p>',
            nested: { safe: 'text' },
            array: [{ safe: 'value' }],
        })
        expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
    })

    it('rejects overly deep or high-node-count payloads', () => {
        let deep: Record<string, unknown> = { ok: true }
        for (let i = 0; i < 20; i++) deep = { child: deep }
        expect(() => sanitizeObject(deep, { html: false })).toThrow()

        const wide = Array.from({ length: 2100 }, (_, i) => i)
        expect(() => sanitizeObject(wide, { html: false })).toThrow()
    })
})
