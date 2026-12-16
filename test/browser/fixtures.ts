import { test as nuxtTest, expect } from '@nuxt/test-utils/playwright'
import type { BrowserContext, Locator, Page, Response } from '@playwright/test'

import labels from '../../i18n/locales/en-US.json' with { type: 'json' }
import { startTestRuntime, type FixtureUser, type TestRuntime } from '../helpers/runtime'
import { fixturePng, seedCatalogItem } from '../helpers/seeds'

export { expect, labels }

export const authenticate = async (context: BrowserContext, user: FixtureUser) => {
    await context.addCookies(user.cookies)
}

export const test = nuxtTest.extend<{ account: FixtureUser }, { runtime: TestRuntime }>({
    runtime: [
        // Playwright requires an object pattern even when a fixture has no dependencies.
        // eslint-disable-next-line no-empty-pattern
        async ({}, use) => {
            const runtime = await startTestRuntime()
            try {
                await use(runtime)
            } finally {
                await runtime.clean()
            }
        },
        { scope: 'worker', timeout: 150_000 },
    ],
    nuxt: [
        async ({ runtime }, use) => {
            await use({ rootDir: runtime.root, host: runtime.origin, browser: false, dev: true })
        },
        { scope: 'worker' },
    ],
    account: async ({ runtime }, use) => {
        await use(await runtime.createUser())
    },
    context: async ({ context, runtime }, use, testInfo) => {
        await context.route('**/*', async (route) => {
            const { hostname } = new URL(route.request().url())
            await (['localhost', '127.0.0.1', '[::1]'].includes(hostname)
                ? route.continue()
                : route.abort('blockedbyclient'))
        })
        await use(context)
        if (testInfo.status !== testInfo.expectedStatus)
            await testInfo.attach('nuxt-server.log', {
                body: runtime.diagnostics(),
                contentType: 'text/plain',
            })
    },
})

export const btn = (scope: Page | Locator, name: string) =>
    scope.getByRole('button', { name, exact: true })
export const clickBtn = (scope: Page | Locator, name: string) => btn(scope, name).click()
export const menuItem = (scope: Page | Locator, name: string) =>
    scope.getByRole('menuitem', { name, exact: true })
export const opt = (page: Page, name: string) => page.getByRole('option', { name, exact: true })
export const heading = (page: Page, name: string) =>
    page.getByRole('heading', { name, exact: true })
export const nameInput = (page: Page) =>
    page.getByRole('textbox', { name: labels.setup.compose.nameLabel })
export const itemSearch = (page: Page) =>
    page.getByRole('combobox', { name: labels.commandPalette.itemSearch.placeholder })
export const entries = (page: Page) => page.locator('[data-entry-id]')
const draftStatus = (page: Page) => page.getByTestId('draft-status')
export const expectDraftStatus = (page: Page, key: keyof typeof labels.setup.compose.draftStatus) =>
    expect(draftStatus(page)).toHaveText(labels.setup.compose.draftStatus[key])
export const draftIdFrom = (page: Page) => new URL(page.url()).searchParams.get('draftId')!
export const waitHydrated = (page: Page) =>
    page.waitForFunction(
        () =>
            (
                globalThis as unknown as { useNuxtApp?: () => { isHydrating?: boolean } }
            ).useNuxtApp?.().isHydrating === false,
    )
export const getJson = async <T = Record<string, unknown>>(page: Page, path: string) =>
    (await (await page.request.get(path)).json()) as T
export const sessionUserId = async (page: Page): Promise<string | undefined> =>
    (await getJson<{ user?: { id?: string } } | null>(page, '/api/auth/get-session'))?.user?.id
export const draftOwner = async (runtime: TestRuntime, id: string) =>
    (await runtime.db.query.setupDrafts.findFirst({ where: { id } }))?.userId
export const waitRes = (page: Page, match: (r: Response) => boolean) => page.waitForResponse(match)
export const postTransfer = (
    page: Page,
    id: string,
    targetSessionToken: string,
    expectedRevision: number,
) =>
    page.request.post(`/api/setup-drafts/${id}/transfer`, {
        data: { targetSessionToken, expectedRevision },
    })

export const openAs = async (
    context: BrowserContext,
    goto: (url: string, options?: { waitUntil?: 'hydration' }) => Promise<unknown>,
    user: FixtureUser,
    path = '/en/setup/compose',
) => {
    await authenticate(context, user)
    await goto(path, { waitUntil: 'hydration' })
}

export const addCatalogItem = async (page: Page, runtime: TestRuntime, name: string) => {
    const item = await seedCatalogItem(runtime, name)
    await itemSearch(page).fill(item.name)
    await opt(page, item.name).click()
    return item
}

export const uploadComposeImages = async (
    page: Page,
    files: { name: string; width?: number; height?: number }[] = [{ name: 'fixture.png' }],
) => {
    const chooser = page.waitForEvent('filechooser')
    await clickBtn(page, labels.setup.compose.images.add)
    await (
        await chooser
    ).setFiles(
        files.map(({ name, width, height }) => ({
            name,
            mimeType: 'image/png',
            buffer: fixturePng(width, height),
        })),
    )
}

const openComposeTab = async (page: Page, tabName: string) => {
    const tab = page.getByRole('tab', { name: tabName, exact: true })
    if (await tab.isVisible()) await tab.click()
}
export const openItems = (page: Page) => openComposeTab(page, labels.setup.compose.mobile.items)
export const openDetails = (page: Page) => openComposeTab(page, labels.setup.compose.mobile.details)
export const switchToMobileItems = async (page: Page) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(
        page.getByRole('tab', { name: labels.setup.compose.mobile.items, exact: true }),
    ).toBeVisible()
    await openItems(page)
}
