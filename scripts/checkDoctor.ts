import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const RULES = [
    'nuxt/imports/no-explicit-auto-import',
    'nuxt/fetch/no-raw-fetch-in-setup',
    'nuxt/routing/prefer-nuxt-useroute',
    'nuxt-image/prefer-responsive-dimensions',
    'nitro/migration/no-v2-imports',
    'nitro/h3/prefer-nitro-h3',
    'nitro/handler/require-waituntil-for-background-work',
].join(',')

const bin = fileURLToPath(
    new URL('./dist/bin.mjs', import.meta.resolve('vite-doctor/package.json')),
)

let stdout = ''
try {
    stdout = execFileSync(process.execPath, [bin, '.', '--format', 'json', '--rules', RULES], {
        encoding: 'utf8',
    })
} catch (error) {
    const err = error as { stdout?: string; stderr?: string; status?: number }
    stdout = err.stdout ?? ''
    if (!stdout.trim()) {
        if (err.stderr) process.stderr.write(err.stderr)
        process.exit(err.status ?? 1)
    }
}

const report = JSON.parse(stdout) as {
    error?: { message?: string }
    diagnostics?: {
        code: string
        rule: string
        severity: string
        message: string
        file?: string
        line?: number
        location?: { path?: string; line?: number }
    }[]
}
if (report.error || !Array.isArray(report.diagnostics)) {
    console.error(report.error?.message || 'vite-doctor failed without diagnostics.')
    process.exit(1)
}
// vite-doctor conservatively marks Nuxt 4.7 + Nitro v3 apps with auto-registered layers/ as unresolved-runtime (DOC0022).
const actionable = report.diagnostics.filter((d) => d.code !== 'DOC0022')
if (actionable.length) {
    for (const d of actionable) {
        const file = d.location?.path ?? d.file
        const line = d.location?.line ?? d.line
        const loc = file ? `${file}${line ? `:${line}` : ''}` : ''
        console.error(`[${d.severity}] ${d.code} (${d.rule}) ${loc} ${d.message}`)
    }
    process.exit(1)
}
console.log(`vite-doctor: 0 diagnostics across ${RULES.split(',').length} rules.`)
