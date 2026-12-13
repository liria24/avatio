const BETTER_AUTH_SESSION_COOKIE_NAMES = new Set([
    'better-auth.session_token',
    '__Secure-better-auth.session_token',
    '__Host-better-auth.session_token',
    'better-auth-session-token',
    'better-auth.session_data',
    '__Secure-better-auth.session_data',
    '__Host-better-auth.session_data',
    'better-auth-session-data',
])

const BETTER_AUTH_MULTI_SESSION_RE = /^(?:__Secure-|__Host-)?better-auth[.-]session_token_multi-/

const isBetterAuthSessionCookieName = (name: string) =>
    BETTER_AUTH_SESSION_COOKIE_NAMES.has(name) || BETTER_AUTH_MULTI_SESSION_RE.test(name)

export const hasBetterAuthSessionCookie = (cookieHeader?: string | null) =>
    Boolean(
        cookieHeader?.split(';').some((cookie) => {
            const separator = cookie.indexOf('=')
            return separator > 0 && isBetterAuthSessionCookieName(cookie.slice(0, separator).trim())
        }),
    )
