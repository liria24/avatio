import sanitizeHtml from 'sanitize-html'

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

const sanitizeObject = <T>(obj: T, options: { html?: boolean } = { html: true }): T => {
    if (typeof obj === 'string')
        return (options.html === false ? obj : sanitizeHtml(obj, HTML_OPTIONS)) as T
    if (Array.isArray(obj)) return obj.map((item) => sanitizeObject(item, options)) as T
    if (obj && typeof obj === 'object') {
        const sanitized: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(obj))
            if (!unsafeKeys.has(k)) sanitized[k] = sanitizeObject(v, options)
        return sanitized as T
    }
    return obj
}

export default sanitizeObject
