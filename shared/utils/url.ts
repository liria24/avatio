import { z } from 'zod'

const hasControlChar = (value: string): boolean => {
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i)
        if (code <= 0x1f || code === 0x7f) return true
    }
    return false
}

export const isSafeHttpUrl = (value: string): boolean => {
    if (!value || hasControlChar(value)) return false
    try {
        const parsed = new URL(value)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
        return false
    }
}

export const httpUrlSchema = z
    .string()
    .trim()
    .max(2048, 'URL は最大 2048 文字です。')
    .refine(isSafeHttpUrl, 'http または https の有効な URL を入力してください。')

export const isSafeInternalRedirect = (value: unknown): value is string => {
    if (typeof value !== 'string') return false
    const trimmed = value.trim()
    if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\'))
        return false
    if (hasControlChar(trimmed) || trimmed.includes('\\')) return false
    try {
        const resolved = new URL(trimmed, 'https://avatio.invalid')
        return resolved.origin === 'https://avatio.invalid'
    } catch {
        return false
    }
}
