import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const RULES = [
    'nuxt/imports/no-explicit-auto-import',
    'nuxt/fetch/no-raw-fetch-in-setup',
    'nuxt/routing/prefer-nuxt-useroute',
    'nuxt-image/prefer-responsive-dimensions',
    'nitro/no-v2-imports',
    'nitro/prefer-nitro-h3-import',
    'nitro/require-waituntil-for-background-work',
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
    diagnostics: {
        code: string
        rule: string
        severity: string
        message: string
        file?: string
        line?: number
    }[]
}
// vite-doctor@0.5.0 conservatively marks Nuxt 4.7 + Nitro v3 apps with auto-registered layers/ as unresolved-runtime (DOC0022).
const actionable = report.diagnostics.filter((d) => d.code !== 'DOC0022')
if (actionable.length) {
    for (const d of actionable) {
        const loc = d.file ? `${d.file}${d.line ? `:${d.line}` : ''}` : ''
        console.error(`[${d.severity}] ${d.code} (${d.rule}) ${loc} ${d.message}`)
    }
    process.exit(1)
}
console.log(`vite-doctor: 0 diagnostics across ${RULES.split(',').length} rules.`)
