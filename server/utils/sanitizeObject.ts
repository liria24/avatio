import { createError } from 'nitro/h3'
import sanitizeHtml from 'sanitize-html'

const MAX_SANITIZE_DEPTH = 16
const MAX_SANITIZE_NODES = 2_000
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype'])
const HTML_OPTIONS: sanitizeHtml.IOptions = {
    allowedTags: [
        'span',
        'div',
        'ul',
        'ol',
        'li',
        'p',
        'br',
        'b',
        'strong',
        'em',
        'u',
        'h1',
        'h2',
        'h3',
        'h4',
        'h5',
        'h6',
        'blockquote',
        'a',
        'img',
        'code',
        'pre',
        'table',
        'thead',
        'tbody',
        'tr',
        'th',
        'td',
    ],
    allowedAttributes: { a: ['href', 'target'], img: ['src', 'alt', 'title', 'width', 'height'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    disallowedTagsMode: 'discard',
}

const walk = <T>(
    obj: T,
    options: { html?: boolean },
    depth: number,
    state: { nodes: number },
): T => {
    if (depth > MAX_SANITIZE_DEPTH || ++state.nodes > MAX_SANITIZE_NODES)
        throw createError({
            statusCode: 400,
            statusMessage: 'Bad Request',
            message: 'Payload exceeds maximum nesting or node limit.',
        })

    if (typeof obj === 'string')
        return (options.html === false ? obj : sanitizeHtml(obj, HTML_OPTIONS)) as T
    if (Array.isArray(obj)) return obj.map((item) => walk(item, options, depth + 1, state)) as T
    if (obj && typeof obj === 'object') {
        const sanitized: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(obj))
            if (!unsafeKeys.has(k)) sanitized[k] = walk(v, options, depth + 1, state)
        return sanitized as T
    }
    return obj
}

const sanitizeObject = <T>(obj: T, options: { html?: boolean } = { html: true }): T =>
    walk(obj, options, 0, { nodes: 0 })

export default sanitizeObject
