import { existsSync } from 'node:fs'

import { definePlugin } from 'nitro'

import { getLocalD1Paths } from '../../config/localD1'

export default definePlugin(async (nitroApp) => {
    const paths = getLocalD1Paths(process.cwd())
    if (!existsSync(paths.configPath)) return
    const { getPlatformProxy } = await import('wrangler')
    const proxy = await getPlatformProxy({
        configPath: paths.configPath,
        persist: { path: paths.proxyPersistencePath },
        remoteBindings: false,
    })
    ;(globalThis as typeof globalThis & { __env__?: unknown }).__env__ = proxy.env
    nitroApp.hooks.hook('close', () => proxy.dispose())
})
