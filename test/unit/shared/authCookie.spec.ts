import { describe, expect, it } from 'vite-plus/test'

import { hasBetterAuthSessionCookie } from '../../../shared/utils/authCookie'

describe('hasBetterAuthSessionCookie', () => {
    it('matches supported Better Auth session, data, and multi-session cookies', () => {
        expect(
            [
                'i18n_redirected=ja',
                'better-auth.session_token-extra=value',
                'unrelated-better-auth=value',
            ].map(hasBetterAuthSessionCookie),
        ).toEqual([false, false, false])
        expect(
            [
                'theme=dark; better-auth.session_token=value',
                '__Secure-better-auth.session_token=value',
                '__Host-better-auth.session_token=value',
                'better-auth-session-token=value',
                'better-auth.session_data=cached',
                '__Secure-better-auth.session_data=cached',
                'better-auth.session_token_multi-user1=value',
                '__Secure-better-auth.session_token_multi-user1=value',
            ].map(hasBetterAuthSessionCookie),
        ).toEqual([true, true, true, true, true, true, true, true])
    })
})
