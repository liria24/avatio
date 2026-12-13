import { describe, expect, it } from 'vite-plus/test'

import { httpUrlSchema, isSafeHttpUrl, isSafeInternalRedirect } from '../../../shared/utils/url'

describe('URL and internal redirect validation', () => {
    it('allows only http and https URLs in isSafeHttpUrl and httpUrlSchema', () => {
        for (const allowed of [
            'https://avatio.me/path?x=1#y',
            'http://localhost:3000/callback',
            'HTTPS://EXAMPLE.COM',
        ]) {
            expect(isSafeHttpUrl(allowed)).toBe(true)
            expect(httpUrlSchema.safeParse(allowed).success).toBe(true)
        }

        for (const blocked of [
            '',
            'javascript:alert(1)',
            'JaVaScRiPt:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            'vbscript:msgbox(1)',
            'file:///etc/passwd',
            '/relative/path',
            '//evil.example.com',
            'https://example.com\nX-Injected: 1',
        ]) {
            expect(isSafeHttpUrl(blocked)).toBe(false)
            expect(httpUrlSchema.safeParse(blocked).success).toBe(false)
        }
    })

    it('allows relative site paths and rejects open redirects in isSafeInternalRedirect', () => {
        for (const safe of ['/', '/settings', '/en/setups?page=2#top', '/@liria'])
            expect(isSafeInternalRedirect(safe)).toBe(true)

        for (const unsafe of [
            '',
            '//evil.example.com',
            '///evil.example.com',
            '/\\evil.example.com',
            'https://evil.example.com',
            'javascript:alert(1)',
            'settings/profile',
            '/path\r\nSet-Cookie: bad=1',
            '/path?x=1\0',
        ])
            expect(isSafeInternalRedirect(unsafe)).toBe(false)
    })
})
