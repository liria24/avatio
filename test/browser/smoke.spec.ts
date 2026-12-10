import { randomUUID } from 'node:crypto'

import ja from '../../i18n/locales/ja-JP.json' with { type: 'json' }
import { seedSetup } from '../helpers/seeds'
import {
    addCatalogItem,
    btn,
    clickBtn,
    entries,
    expect,
    expectDraftStatus,
    getJson,
    heading,
    itemSearch,
    labels,
    menuItem,
    nameInput,
    openAs,
    openDetails,
    openItems,
    sessionUserId,
    test,
    uploadComposeImages,
    waitHydrated,
    waitRes,
} from './fixtures'

test('login survives reload and logout revokes the browser session', async ({
    page,
    goto,
    account,
}) => {
    await goto('/en/login', { waitUntil: 'hydration' })
    await page.locator('input[type=email]').fill(account.email)
    await page.locator('input[type=password]').fill(account.password)
    await clickBtn(page, labels.modal.login.local.login)
    await expect.poll(() => sessionUserId(page)).toBe(account.id)
    await expect(page).toHaveURL(`${new URL(page.url()).origin}/en`)
    const userMenu = page.getByRole('button', { name: labels.header.userMenu })
    await expect(userMenu).toBeVisible()
    await page.reload()
    await waitHydrated(page)
    await userMenu.click()
    const [logout] = await Promise.all([
        waitRes(
            page,
            (r) => r.url().endsWith('/api/auth/sign-out') && r.request().method() === 'POST',
        ),
        page.waitForEvent('load'),
        menuItem(page, labels.header.menu.logout).click(),
    ])
    expect(logout.status()).toBe(200)
    await waitHydrated(page)
    await expect(userMenu).toBeHidden()
    expect(await getJson(page, '/api/auth/get-session')).toBeNull()
})

test('compose saves, publishes once and edits the same Setup', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    await openAs(context, goto, account)
    const title = `Publish ${randomUUID()}`
    await nameInput(page).fill(title)
    await openItems(page)
    const item = await addCatalogItem(page, runtime, `Catalog ${randomUUID()}`)
    await expectDraftStatus(page, 'saved')
    const created = waitRes(
        page,
        (r) => r.url().endsWith('/api/setups') && r.request().method() === 'POST',
    )
    await clickBtn(page, labels.setup.compose.publishButton)
    const response = await created
    expect(response.status()).toBe(200)
    const setup = (await response.json()) as { id: string }
    const viewLink = page
        .getByRole('dialog')
        .getByRole('link', { name: labels.modal.publishComplete.viewSetup, exact: true })
    await viewLink.click()
    await expect(page).toHaveURL(new RegExp(`/en/${setup.id}$`))
    await expect(heading(page, title)).toBeVisible()
    await goto(`/en/setup/compose?edit=${setup.id}`, { waitUntil: 'hydration' })
    await nameInput(page).fill(`${title} edited`)
    const edited = waitRes(
        page,
        (r) => r.url().endsWith(`/api/setups/${setup.id}`) && r.request().method() === 'PUT',
    )
    await clickBtn(page, labels.setup.compose.updateButton)
    expect((await edited).status()).toBe(200)
    await viewLink.click()
    await expect(heading(page, `${title} edited`)).toBeVisible()
    expect(await getJson(page, `/api/me/setups/${setup.id}`)).toMatchObject({
        id: setup.id,
        name: `${title} edited`,
        entries: [{ catalogItem: { id: item.id } }],
    })
})

test('initial legal review accepts both documents and stays accepted after reload', async ({
    page,
    goto,
    context,
    runtime,
}) => {
    await openAs(context, goto, await runtime.createUser({ initialLegal: true }), '/en')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText(labels.modal.agreeTerms.initial.title)
    await clickBtn(dialog, labels.modal.agreeTerms.agree)
    await expect(dialog).toBeHidden()
    await page.reload()
    await expect(dialog).toBeHidden()
    expect(await getJson(page, '/api/avatio/legal/status?locale=en')).toMatchObject({
        needsAgreement: false,
    })
})

for (const [locale, messages] of [
    ['ja', ja],
    ['en', labels],
] as const)
    test(`content works through direct requests and client links in ${locale}`, async ({
        page,
        goto,
    }) => {
        const prefix = locale === 'ja' ? '' : '/en'
        const direct = await page.request.get(`${prefix}/faq`)
        expect(direct.status()).toBe(200)
        expect(await direct.text()).toContain('Avatio')
        await goto(`${prefix}/faq`, { waitUntil: 'hydration' })
        await expect(page.locator('main')).toContainText('Avatio')
        const res = await page.request.get(`/api/avatio/content/terms?locale=${locale}`)
        expect(res.status()).toBe(200)
        expect(await res.json()).toMatchObject({
            locale: 'ja',
            requestedLocale: locale,
            isFallback: locale === 'en',
        })
        await page
            .getByRole('link', { name: messages.modal.login.footer.terms, exact: true })
            .first()
            .click()
        await expect(page).toHaveURL(`${new URL(page.url()).origin}${prefix}/terms`)
        await expect(page.locator('main')).toContainText(
            locale === 'en'
                ? messages.content.fallbackDescription
                : messages.modal.login.footer.terms,
        )
    })

test('keyboard item reordering and removal preserve focus and mobile tab search', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    await openAs(context, goto, account)
    await openItems(page)
    const first = await addCatalogItem(page, runtime, `First ${randomUUID()}`)
    const second = await addCatalogItem(page, runtime, `Second ${randomUUID()}`)
    const reorder = page.getByRole('button', {
        name: labels.reorder.label.replace('{name}', second.name),
    })
    await reorder.focus()
    await page.keyboard.press('Enter')
    await menuItem(page, labels.reorder.up).focus()
    await page.keyboard.press('Enter')
    await expect(reorder).toBeFocused()
    await expect(entries(page).first()).toContainText(second.name)
    await btn(page, labels.dynamicFields.remove.replace('{name}', second.name)).focus()
    await page.keyboard.press('Enter')
    await expect(btn(page, labels.dynamicFields.remove.replace('{name}', first.name))).toBeFocused()
    const search = itemSearch(page)
    await search.fill('retained search')
    await openDetails(page)
    await openItems(page)
    await expect(search).toHaveValue('retained search')
})

test('image upload renders, publishes and opens a keyboard-accessible gallery', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    await openAs(context, goto, account)
    const title = `Image ${randomUUID()}`
    await nameInput(page).fill(title)
    await uploadComposeImages(page)
    await expect(
        page.getByRole('img', { name: `${labels.setup.compose.images.preview} 1`, exact: true }),
    ).toBeVisible()
    await openItems(page)
    await addCatalogItem(page, runtime, `Image item ${randomUUID()}`)
    const publish = btn(page, labels.setup.compose.publishButton)
    await expect(publish).toBeInViewport({ ratio: 1 })
    await publish.click()
    await page
        .getByRole('dialog')
        .getByRole('link', { name: labels.modal.publishComplete.viewSetup, exact: true })
        .click()
    await expect(heading(page, title)).toBeVisible()
    const trigger = btn(
        page,
        labels.imageViewer.open.replace('{name}', title).replace('{index}', '1'),
    )
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(
        page.getByRole('dialog', { name: `${title}${labels.setup.viewer.imageAlt}`, exact: true }),
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
})

test('private Setup remains visible only to its owner in a browser', async ({
    page,
    goto,
    context,
    account,
    runtime,
    browser,
}) => {
    const setup = await seedSetup(runtime, account, { public: false })
    await openAs(context, goto, account, `/en/${setup.id}`)
    await expect(heading(page, 'Fixture Setup')).toBeVisible()
    const anon = await browser.newContext({ serviceWorkers: 'block' })
    try {
        await anon.route('**/*', (r) =>
            ['localhost', '127.0.0.1'].includes(new URL(r.request().url()).hostname)
                ? r.continue()
                : r.abort(),
        )
        const anonPage = await anon.newPage()
        expect((await anonPage.goto(`${runtime.origin}/en/${setup.id}`))?.status()).toBe(404)
        await expect(heading(anonPage, 'Fixture Setup')).toHaveCount(0)
    } finally {
        await anon.close()
    }
})

test('admin report tabs activate only when selected with the keyboard', async ({
    page,
    goto,
    context,
    runtime,
}) => {
    await openAs(context, goto, runtime.admin, '/en/admin/reports')
    const tabs = page.getByRole('tab')
    await expect(tabs).toHaveCount(3)
    await tabs.nth(0).focus()
    await page.keyboard.press('ArrowRight')
    await expect(tabs.nth(1)).toBeFocused()
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(page).toHaveURL(/tab=setup/)
    await expect(page.getByRole('tabpanel')).toBeVisible()
})
