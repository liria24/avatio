import type { Source } from 'comark-content'
import { z } from 'zod'

import type { ContentSourceMetadata } from '../../content'

const CONTENT_FETCH_TIMEOUT_MS = 5_000
const MAX_CONTENT_BYTES = 1024 * 1024

const fetchContentResource = async (url: string, init?: RequestInit): Promise<Uint8Array> => {
    const response = await fetch(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(CONTENT_FETCH_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`Content request failed: ${response.status}`)

    const contentLength = Number(response.headers.get('content-length') ?? 0)
    if (Number.isFinite(contentLength) && contentLength > MAX_CONTENT_BYTES)
        throw new Error(`Content response exceeded ${MAX_CONTENT_BYTES} bytes.`)

    const reader = response.body?.getReader()
    if (!reader) {
        const buf = new Uint8Array(await response.arrayBuffer())
        if (buf.byteLength > MAX_CONTENT_BYTES)
            throw new Error(`Content response exceeded ${MAX_CONTENT_BYTES} bytes.`)
        return buf
    }

    const chunks: Uint8Array[] = []
    let total = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value) continue
            total += value.byteLength
            if (total > MAX_CONTENT_BYTES) {
                await reader.cancel().catch(() => undefined)
                throw new Error(`Content response exceeded ${MAX_CONTENT_BYTES} bytes.`)
            }
            chunks.push(value)
        }
    } finally {
        reader.releaseLock()
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }
    return bytes
}

const resolveBranchCommit = async (repo: string, branch: string) => {
    let bytes: Uint8Array
    try {
        bytes = await fetchContentResource(
            `https://github.com/${repo}.git/info/refs?service=git-upload-pack`,
            {
                headers: { 'User-Agent': 'Avatio' },
                cache: 'no-store',
            },
        )
    } catch (error) {
        throw new Error(
            error instanceof Error
                ? `Content revision lookup failed: ${error.message}`
                : 'Content revision lookup failed',
            { cause: error },
        )
    }
    const decoder = new TextDecoder()
    // Git smart HTTP advertises current refs without the shared-IP REST API quota.
    for (let offset = 0; offset < bytes.length;) {
        const prefix = decoder.decode(bytes.subarray(offset, offset + 4))
        if (!/^[a-f0-9]{4}$/i.test(prefix)) throw new Error('Invalid Git reference packet.')
        const length = Number.parseInt(prefix, 16)
        if (length === 0) {
            offset += 4
            continue
        }
        if (length < 4 || offset + length > bytes.length)
            throw new Error('Invalid Git reference packet length.')
        const packet = decoder.decode(bytes.subarray(offset + 4, offset + length))
        const reference = /^([a-f0-9]{40}) ([^\0\n]+)(?:\0[^\n]*)?\n?$/.exec(packet)
        if (reference?.[1] && reference[2] === `refs/heads/${branch}`) return reference[1]
        offset += length
    }
    throw new Error('Content branch was not advertised.')
}

export const createGithubContentSource = (options: {
    repo: string
    branch: string
    path: string
}) => {
    // Resolve lazily: a cached manifest/legal-status read needs no GitHub request.
    let resolved: Promise<{ keys: string[]; commit: string }> | undefined
    const resolve = () =>
        (resolved ??= (async () => {
            const commit = await resolveBranchCommit(options.repo, options.branch)
            const treeBytes = await fetchContentResource(
                `https://ungh.cc/repos/${options.repo}/files/${commit}`,
            )
            const { files } = z
                .object({ files: z.array(z.object({ path: z.string().min(1) })) })
                .parse(JSON.parse(new TextDecoder().decode(treeBytes)))
            const prefix = `${options.path}/`
            const keys = files
                .filter(({ path }) => path.startsWith(prefix))
                .map(({ path }) => path.slice(prefix.length))
            if (
                keys.some((key) =>
                    key.split('/').some((part) => !part || part === '.' || part === '..'),
                )
            )
                throw new Error('Invalid content source path.')
            return { keys, commit }
        })())
    const readBytes = async (key: string) => {
        const { keys, commit } = await resolve()
        if (!keys.includes(key)) throw new Error('Unknown content source path.')
        const path = `${options.path}/${key}`.split('/').map(encodeURIComponent).join('/')
        return fetchContentResource(
            `https://raw.githubusercontent.com/${options.repo}/${commit}/${path}`,
        )
    }
    return {
        source: {
            expensiveReads: true,
            keys: async () => (await resolve()).keys,
            getItem: async (key: string) => new TextDecoder().decode(await readBytes(key)),
            getItemRaw: async (key: string) => readBytes(key),
        } satisfies Source,
        sourceMetadata: async (
            key: string,
        ): Promise<Omit<ContentSourceMetadata, 'sourceRevision'>> => {
            const { commit } = await resolve()
            const path = `${options.path}/${key}`
            return {
                path,
                sourceCommit: commit,
                sourceUrl: `https://github.com/${options.repo}/blob/${commit}/${path}`,
                historyUrl: `https://github.com/${options.repo}/commits/${encodeURIComponent(options.branch)}/${path}`,
            }
        },
    }
}
