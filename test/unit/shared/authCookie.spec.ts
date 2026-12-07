import { describe, expect, it } from 'vite-plus/test'

import { hasBetterAuthSessionCookie } from '../../../shared/utils/authCookie'

describe('hasBetterAuthSessionCookie', () => {
    it('matches only supported session cookie names', () => {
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
                'better-auth-session-token=value',
            ].map(hasBetterAuthSessionCookie),
        ).toEqual([true, true, true])
    })
})
