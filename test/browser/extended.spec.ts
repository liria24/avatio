import { randomUUID } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { eq } from 'drizzle-orm'

import { setupReports, users } from '../../database/schema'
import { seedCatalogItem, seedSetup } from '../helpers/seeds'
import {
    addCatalogItem,
    authenticate,
    btn,
    clickBtn,
    draftIdFrom,
    draftOwner,
    entries,
    expect,
    expectDraftStatus,
    getJson,
    itemSearch,
    labels,
    menuItem,
    nameInput,
    openAs,
    openDetails,
    opt,
    postTransfer,
    sessionUserId,
    switchToMobileItems,
    test,
    uploadComposeImages,
    waitHydrated,
    waitRes,
} from './fixtures'

const expectAxeClean = async (page: Page, include?: string) => {
    const builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa'])
    if (include) builder.include(include)
    expect((await builder.analyze()).violations).toEqual([])
}

test.describe('point editor', () => {
    test.use({ hasTouch: true })
    test('point editing commits completed operations, cancels moves, and restores saved points at mobile width', async ({
        page,
        goto,
        context,
        runtime,
    }, testInfo) => {
        test.setTimeout(120_000)
        page.setDefaultNavigationTimeout(60_000)
        const admin = await runtime.createUser({ role: 'admin' })
        await openAs(context, goto, admin)
        page.setDefaultTimeout(10_000)
        await clickBtn(page, labels.cookie.accept)
        const [first, second] = [
            await addCatalogItem(page, runtime, `Point first ${randomUUID()}`),
            await addCatalogItem(page, runtime, `Point second ${randomUUID()}`),
        ]
        await uploadComposeImages(page, [
            { name: 'portrait.png', width: 640, height: 960 },
            { name: 'landscape.png', width: 960, height: 640 },
        ])
        const pts = labels.setup.compose.points
        const triggers = btn(page, pts.title)
        await expect(triggers).toHaveCount(4)
        await triggers.nth(0).click()
        const dialog = page.getByRole('dialog', { name: pts.title })
        const image = dialog.getByRole('img', {
            name: labels.setup.compose.images.preview,
            exact: true,
        })
        const markers = dialog.locator('[data-point-id]')
        const marker = markers.first()
        const pick = (name: string) => page.getByRole('option').filter({ hasText: name }).click()
        const clickImg = async (x: number, y: number) => {
            const b = (await image.boundingBox())!
            await image.click({ position: { x: b.width * x, y: b.height * y } })
        }
        const add = async (x: number, y: number, name: string) => {
            await clickImg(x, y)
            await pick(name)
        }
        const drag = async () => {
            const b = (await marker.boundingBox())!
            await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
            await page.mouse.down()
            await page.mouse.move(b.x + b.width / 2 + 35, b.y + b.height / 2 + 20, { steps: 5 })
        }
        const markerAction = async (label: string) => {
            await marker.click()
            await clickBtn(page, label)
        }
        await expect(btn(dialog, pts.add)).toBeEnabled()
        await add(0.3, 0.3, first.name)
        await add(0.7, 0.6, first.name)
        await expect(markers).toHaveCount(2)
        const original = (await marker.getAttribute('style'))!
        await drag()
        await page.mouse.up()
        await expect(marker).not.toHaveAttribute('style', original)
        const moved = (await marker.getAttribute('style'))!
        await clickBtn(dialog, pts.undo)
        await expect(marker).toHaveAttribute('style', original)
        await clickBtn(dialog, pts.redo)
        await expect(marker).toHaveAttribute('style', moved)
        await drag()
        await marker.dispatchEvent('pointercancel', {
            pointerId: 1,
            pointerType: 'mouse',
            bubbles: true,
        })
        await page.mouse.up()
        await expect(marker).toHaveAttribute('style', moved)
        await marker.focus()
        await page.keyboard.down('ArrowRight')
        await page.keyboard.press('Escape')
        await page.keyboard.up('ArrowRight')
        await expect(marker).toHaveAttribute('style', moved)
        await marker.press('Shift+ArrowDown')
        await expect(marker).not.toHaveAttribute('style', moved)
        await clickBtn(dialog, pts.undo)
        await expect(marker).toHaveAttribute('style', moved)
        await markerAction(pts.changeItem)
        await pick(second.name)
        await expect(marker).toHaveAttribute('aria-label', second.name)
        await markerAction(pts.move)
        await clickImg(0.1, 0.8)
        expect(await marker.evaluate((el) => parseFloat(el.style.left))).toBeCloseTo(10, 0)
        expect(await marker.evaluate((el) => parseFloat(el.style.top))).toBeCloseTo(80, 0)
        const destination = (await marker.getAttribute('style'))!
        await marker.click()
        await clickImg(0.5, 0.2)
        await expect(page.getByRole('option')).toHaveCount(0)
        await expect(markers).toHaveCount(2)
        await markerAction(pts.remove)
        await expect(markers).toHaveCount(1)
        await clickBtn(dialog, pts.undo)
        await expect(markers).toHaveCount(2)
        await page.screenshot({ path: testInfo.outputPath('points-desktop.png') })
        await clickBtn(dialog, pts.done)
        await expect(dialog).toBeHidden()
        await triggers.nth(2).click()
        await add(0.5, 0.5, second.name)
        await expect(markers).toHaveCount(1)
        await clickBtn(dialog, pts.done)
        await expectDraftStatus(page, 'saved')
        const draftUrl = page.url()
        const saved = await getJson<{ content: { points: { imageId: string }[] } }>(
            page,
            `/api/setup-drafts/${draftIdFrom(page)}`,
        )
        expect([
            saved.content.points.length,
            new Set(saved.content.points.map((p) => p.imageId)).size,
        ]).toEqual([3, 2])
        await page.setViewportSize({ width: 390, height: 844 })
        await goto(draftUrl, { waitUntil: 'hydration' })
        await openDetails(page)
        await triggers.nth(0).click()
        await expect(markers).toHaveCount(2)
        await expect(marker).toHaveAttribute('style', destination)
        await expect(btn(dialog, pts.undo)).toBeDisabled()
        await marker.tap()
        await expect(btn(page, pts.changeItem)).toBeVisible()
        const popover = page.getByRole('dialog', { name: pts.selectItem, exact: true })
        await expect
            .poll(async () => {
                const b = await popover.boundingBox()
                return Boolean(b && b.x >= 15 && b.x + b.width <= 375)
            })
            .toBe(true)
        await expect(popover).toHaveCSS('opacity', '1')
        await page.screenshot({ path: testInfo.outputPath('points-mobile.png') })
        await expectAxeClean(page, '[role="dialog"]')
        await page.keyboard.press('Escape')
        await page.setViewportSize({ width: 844, height: 390 })
        await expect.poll(async () => (await image.boundingBox())?.height ?? 0).toBeGreaterThan(0)
        await expect(btn(dialog, pts.add)).toBeEnabled()
        await runtime.db.update(users).set({ role: 'user' }).where(eq(users.id, admin.id))
        await goto(draftUrl, { waitUntil: 'hydration' })
        await openDetails(page)
        await expect(triggers).toHaveCount(0)
        await expect(dialog).toHaveCount(0)
    })
})

test('catalog input handles IME and Enter, retains focus after the first item, and survives a viewport remount', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    await openAs(context, goto, account)
    const first = await addCatalogItem(page, runtime, `Search first ${randomUUID()}`)
    const search = itemSearch(page)
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('')
    const second = await seedCatalogItem(runtime, `Keyboard second ${randomUUID()}`)
    await search.dispatchEvent('compositionstart')
    await search.fill(second.name)
    await search.press('Enter')
    await expect(entries(page)).toHaveCount(1)
    await search.dispatchEvent('compositionend')
    await expect(opt(page, second.name)).toBeVisible()
    await search.press('ArrowDown')
    await search.press('Enter')
    await expect(entries(page)).toHaveCount(2)
    await expect(search).toHaveValue('')
    await search.fill(first.name)
    await expect(page.getByRole('option').filter({ hasText: first.name })).toHaveAttribute(
        'data-disabled',
        '',
    )
    await switchToMobileItems(page)
    await expect(search).toHaveValue(first.name)
    await search.fill('')
    await search.press('Escape')
    await expect(page.getByRole('option')).toHaveCount(0)
})

test('catalog URL imports require an explicit action and retain partial failures across viewport changes', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    await openAs(context, goto, account)
    const item = await seedCatalogItem(runtime, `URL item ${randomUUID()}`)
    const data = await getJson(page, `/api/items/${item.id}`)
    const requests: string[] = []
    const finish = Promise.withResolvers<void>()
    await context.route('**/api/items/resolve', async (route) => {
        const { reference } = route.request().postDataJSON() as { reference: string }
        requests.push(reference)
        await finish.promise
        const fail = reference.endsWith('/failed')
        await route.fulfill({
            status: fail ? 503 : 200,
            contentType: 'application/json',
            body: JSON.stringify(fail ? { statusCode: 503 } : data),
        })
    })
    const search = itemSearch(page)
    await search.fill(
        'https://example.test/first https://example.test/duplicate https://example.test/failed',
    )
    await expect(opt(page, 'Add 3 URLs')).toBeVisible()
    expect(requests).toEqual([])
    await search.press('ArrowDown')
    await search.press('Enter')
    await expect.poll(() => requests.length).toBe(3)
    await switchToMobileItems(page)
    finish.resolve()
    await expect(entries(page)).toHaveCount(1)
    await expect(
        page.getByText(labels.commandPalette.itemSearch.resolveFailed, { exact: true }),
    ).toBeVisible()
    await expect(
        page.getByText(labels.commandPalette.itemSearch.duplicate, { exact: true }),
    ).toBeVisible()
    await expect(search).toHaveValue('')
    await context.unroute('**/api/items/resolve')
    await context.route('**/api/items/resolve', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) }),
    )
    await clickBtn(page, labels.content.retry)
    await expect(
        page.getByText(labels.commandPalette.itemSearch.resolveFailed, { exact: true }),
    ).toHaveCount(0)
    await expect(entries(page)).toHaveCount(1)
})

test('pointer sorting persists after the item list is unmounted and mounted again', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    await openAs(context, goto, account)
    const [first, second] = [
        await addCatalogItem(page, runtime, `Drag first ${randomUUID()}`),
        await addCatalogItem(page, runtime, `Drag second ${randomUUID()}`),
    ]
    const rows = entries(page)
    await rows.nth(1).locator('.draggable').dragTo(rows.nth(0).locator('.draggable'))
    await expect(rows.first()).toContainText(second.name)
    await expectDraftStatus(page, 'saved')
    const [draftUrl, draftId] = [page.url(), draftIdFrom(page)]
    expect(draftId).toBeTruthy()
    const persistedItems = async () => {
        const res = await page.request.get(`/api/setup-drafts/${draftId}`)
        expect(res.status()).toBe(200)
        return (
            (await res.json()) as { content: { items: { itemId: string }[] } }
        ).content.items.map((i) => i.itemId)
    }
    await expect.poll(persistedItems).toEqual([second.id, first.id])
    await page.locator('header a[href="/en"]').click()
    await expect(page).toHaveURL(`${runtime.origin}/en`)
    await expect(rows).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(draftUrl)
    await expect(rows.first()).toContainText(second.name)
    await rows.nth(1).locator('.draggable').dragTo(rows.nth(0).locator('.draggable'))
    await expect(rows.first()).toContainText(first.name)
    await expectDraftStatus(page, 'saved')
    await expect.poll(persistedItems).toEqual([first.id, second.id])
})

test('shared catalog search preserves admin selection focus and search-filter IDs', async ({
    page,
    goto,
    context,
    runtime,
}) => {
    const item = await seedCatalogItem(runtime, `Shared search ${randomUUID()}`)
    await openAs(context, goto, runtime.admin, '/en/admin/config')
    const search = itemSearch(page)
    await search.fill('https://example.test/none')
    await expect(opt(page, 'Add 1 URL')).toHaveCount(0)
    await search.fill(item.name)
    await opt(page, item.name).click()
    const row = page.locator(`[data-override-id="${item.id}"]`)
    await expect(row).toBeVisible()
    await expect(row.getByRole('combobox')).toBeFocused()
    await goto('/en/search', { waitUntil: 'hydration' })
    await clickBtn(page, labels.search.options.title)
    await clickBtn(page, labels.search.options.addItem)
    await search.fill(item.name)
    await opt(page, item.name).click()
    await expect.poll(() => new URL(page.url()).searchParams.get('itemId')).toBe(item.id)
    await expect(search).toBeHidden()
})

test('IndexedDB recovery survives failed draft saves and stays isolated by owner', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    await authenticate(context, account)
    await context.route('**/api/setup-drafts/*', (route) =>
        route.request().method() === 'PUT'
            ? route.fulfill({
                  status: 503,
                  contentType: 'application/json',
                  body: JSON.stringify({ statusCode: 503 }),
              })
            : route.continue(),
    )
    await goto('/en/setup/compose', { waitUntil: 'hydration' })
    const title = `Recovered ${randomUUID()}`
    const input = nameInput(page)
    await input.fill(title)
    await expectDraftStatus(page, 'error')
    const [draftUrl, id] = [page.url(), draftIdFrom(page)]
    expect(id).toBeTruthy()
    await page.reload()
    await expect(input).toHaveValue(title)
    await context.unroute('**/api/setup-drafts/*')
    await input.fill(`${title} online`)
    await expectDraftStatus(page, 'saved')
    expect(await getJson(page, `/api/setup-drafts/${id}`)).toMatchObject({
        content: { name: `${title} online` },
    })
    await context.clearCookies()
    await openAs(context, goto, await runtime.createUser(), draftUrl)
    await expect(input).not.toHaveValue(`${title} online`)
    expect([
        (await page.request.get(`/api/setup-drafts/${id}`)).status(),
        await draftOwner(runtime, id),
    ]).toEqual([404, account.id])
})

test('two browser tabs surface stale saves without overwriting the committed draft', async ({
    page,
    goto,
    context,
    account,
}) => {
    await openAs(context, goto, account)
    const input = nameInput(page)
    await input.fill('Original two-tab draft')
    await expectDraftStatus(page, 'saved')
    const id = draftIdFrom(page)
    const second = await context.newPage()
    try {
        await second.goto(page.url())
        await waitHydrated(second)
        const secondInput = nameInput(second)
        await expect(secondInput).toHaveValue('Original two-tab draft')
        await input.fill('Committed in first tab')
        await expectDraftStatus(page, 'saved')
        await secondInput.fill('Stale edit in second tab')
        await expectDraftStatus(second, 'conflict')
        await expect(secondInput).toHaveValue('Stale edit in second tab')
        expect(await getJson(page, `/api/setup-drafts/${id}`)).toMatchObject({
            content: { name: 'Committed in first tab' },
        })
    } finally {
        await second.close()
    }
})

test('real signed device sessions transfer a saved draft and image to the selected owner', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    const target = await runtime.createUser()
    for (const u of [account, target, account])
        expect(
            (
                await context.request.post(`${runtime.origin}/api/auth/sign-in/email`, {
                    data: { email: u.email, password: u.password },
                    headers: { origin: runtime.origin },
                })
            ).status(),
        ).toBe(200)
    await goto('/en/setup/compose', { waitUntil: 'hydration' })
    await nameInput(page).fill('Transferred image draft')
    await uploadComposeImages(page, [{ name: 'transfer.png' }])
    await expect(
        page.getByRole('img', { name: `${labels.setup.compose.images.preview} 1`, exact: true }),
    ).toBeVisible()
    await expectDraftStatus(page, 'saved')
    const id = draftIdFrom(page)
    const before = await getJson<{ revision: number }>(page, `/api/setup-drafts/${id}`)
    await clickBtn(page, labels.header.menu.switchAccount)
    await menuItem(page, target.name).click()
    await expect.poll(() => sessionUserId(page)).toBe(target.id)
    await expect(nameInput(page)).toHaveValue('Transferred image draft')
    const transferred = await getJson<{
        revision: number
        content: { images: string[]; imageMetadata: Record<string, { objectKey: string }> }
    }>(page, `/api/setup-drafts/${id}`)
    expect(transferred.revision).toBeGreaterThan(before.revision)
    expect(transferred.content.images).toHaveLength(1)
    const image = transferred.content.images[0]!
    expect(
        transferred.content.imageMetadata[image]?.objectKey.startsWith(`setup/${target.id}/`),
    ).toBe(true)
    expect([(await page.request.get(image)).status(), await draftOwner(runtime, id)]).toEqual([
        200,
        target.id,
    ])
    expect([
        (await postTransfer(page, id, account.session.token, transferred.revision)).status(),
        await draftOwner(runtime, id),
    ]).toEqual([401, target.id])
    await page.reload()
    await expect(nameInput(page)).toHaveValue('Transferred image draft')
})

test('failed account transfers retain the source owner and browser session', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    await openAs(context, goto, account)
    await nameInput(page).fill('Retained source draft')
    await expectDraftStatus(page, 'saved')
    const id = draftIdFrom(page)
    const draft = await getJson<{ revision: number }>(page, `/api/setup-drafts/${id}`)
    const target = await runtime.createUser()
    expect([
        (await postTransfer(page, id, target.session.token, draft.revision)).status(),
        await draftOwner(runtime, id),
        await sessionUserId(page),
    ]).toEqual([401, account.id, account.id])
    await page.reload()
    await expect(nameInput(page)).toHaveValue('Retained source draft')
})

test('legal review refreshes after a stale version and a temporary source failure', async ({
    page,
    goto,
    context,
    runtime,
}) => {
    const account = await runtime.createUser({ initialLegal: true })
    await openAs(context, goto, account, '/en')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('2020-01-01')
    const [termsPath, privacyPath] = [
        join(runtime.root, 'content/ja/terms.md'),
        join(runtime.root, 'content/ja/privacy-policy.md'),
    ]
    const [termsOrig, privacyOrig] = await Promise.all([
        readFile(termsPath, 'utf8'),
        readFile(privacyPath, 'utf8'),
    ])
    const waitStatus = (urlPart: string, status: number) =>
        waitRes(page, (r) => r.url().includes(urlPart) && r.status() === status)
    try {
        await writeFile(termsPath, termsOrig.replace(/^version:.*$/m, "version: '2021-01-01'"))
        const stale = waitStatus('/api/avatio/legal/accept', 409)
        await clickBtn(dialog, labels.modal.agreeTerms.agree)
        await stale
        await expect(dialog).toContainText('2021-01-01')
        await expect(dialog).toContainText(labels.content.loadError)
        await clickBtn(dialog, labels.modal.agreeTerms.agree)
        await expect(dialog).toBeHidden()
        await runtime.db
            .update(users)
            .set({ lastAgreedToTerms: null })
            .where(eq(users.id, account.id))
        await writeFile(privacyPath, privacyOrig.replace(/^version:.*$/m, "version: '2021-01-01'"))
        await page.reload()
        await expect(dialog).toContainText('2021-01-01')
        const unavailablePath = join(runtime.root, `privacy-unavailable-${randomUUID()}.md`)
        await rename(privacyPath, unavailablePath)
        const [unavailable, unavailablePage] = [
            waitStatus('/api/avatio/legal/accept', 503),
            waitStatus('/api/avatio/content/privacy-policy', 404),
        ]
        await clickBtn(dialog, labels.modal.agreeTerms.agree)
        await Promise.all([unavailable, unavailablePage])
        const retry = dialog.getByRole('button', { name: labels.content.retry })
        await expect(retry).toBeVisible()
        await rename(unavailablePath, privacyPath)
        await retry.click()
        await clickBtn(dialog, labels.modal.agreeTerms.agree)
        await expect(dialog).toBeHidden()
    } finally {
        await Promise.all([writeFile(termsPath, termsOrig), writeFile(privacyPath, privacyOrig)])
    }
})

test('admin hiding and resolving reports stay independent, with ban and session revocation enforced', async ({
    page,
    goto,
    context,
    runtime,
}) => {
    const [owner, reporter] = await Promise.all([runtime.createUser(), runtime.createUser()])
    const setup = await seedSetup(runtime, owner)
    const [report] = await runtime.db
        .insert(setupReports)
        .values({
            setupId: setup.id,
            reporterId: reporter.id,
            spam: true,
            comment: 'Synthetic moderation report',
        })
        .returning()
    await openAs(context, goto, runtime.admin, '/en/admin/reports?tab=setup')
    await expect(page.getByRole('tabpanel')).toContainText('Synthetic moderation report')
    await clickBtn(page, labels.admin.reports.actions.label)
    await menuItem(page, labels.admin.reports.actions.hideSetup).click()
    const dialog = page.getByRole('dialog', { name: labels.admin.modal.hideSetup.title })
    await dialog
        .getByRole('textbox', { name: labels.admin.modal.hideSetup.reason })
        .fill('Synthetic moderation reason')
    await clickBtn(dialog, labels.admin.modal.hideSetup.button)
    await expect(dialog).toBeHidden()
    await expect
        .poll(
            async () =>
                (await runtime.db.query.setups.findFirst({ where: { id: setup.id } }))?.hidAt,
        )
        .toBeTruthy()
    expect(
        (await runtime.db.query.setupReports.findFirst({ where: { id: report!.id } }))?.state,
    ).toBe('open')
    await clickBtn(page, labels.admin.reports.actions.resolve)
    await expect
        .poll(
            async () =>
                (await runtime.db.query.setupReports.findFirst({ where: { id: report!.id } }))
                    ?.state,
        )
        .toBe('resolved')
    expect(
        (
            await page.request.patch(`/api/admin/user/${owner.id}`, {
                data: { ban: true, banReason: 'Synthetic ban' },
            })
        ).status(),
    ).toBe(204)
    expect((await runtime.db.query.users.findFirst({ where: { id: owner.id } }))?.banned).toBe(true)
    const target = await runtime.createUser()
    expect(
        (
            await page.request.patch(`/api/admin/user/${target.id}`, {
                data: { revokeUserSessions: true },
            })
        ).status(),
    ).toBe(204)
    expect(
        (
            await context.request.get(`${runtime.origin}/api/setup-drafts`, {
                headers: Object.fromEntries(target.headers),
            })
        ).status(),
    ).toBe(401)
})

test('anonymous feedbacks and user notifications work end-to-end in a real browser', async ({
    page,
    goto,
    context,
    runtime,
}) => {
    const notificationRequests: string[] = []
    page.on('request', (req) => {
        if (req.url().includes('/api/auth/notification/')) notificationRequests.push(req.url())
    })
    await goto('/en', { waitUntil: 'hydration' })
    await waitHydrated(page)
    expect(notificationRequests).toEqual([])

    const msg = `Synthetic browser feedback ${randomUUID()}`
    await clickBtn(page, labels.footer.links.feedback)
    const dialog = page.getByRole('dialog', { name: labels.modal.feedback.title })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('textbox', { name: labels.modal.feedback.comment }).fill(msg)
    await clickBtn(dialog, labels.submit)
    await expect
        .poll(
            async () =>
                (await runtime.db.query.feedbacks.findFirst({ where: { comment: { eq: msg } } }))
                    ?.state,
        )
        .toBe('open')

    await openAs(context, goto, runtime.admin, '/en/admin/feedbacks')
    await expect(page.getByText(msg)).toBeVisible()
    await page.getByText(msg).locator('xpath=..').getByRole('button').click()
    await menuItem(page, labels.admin.feedbacks.close).click()
    await expect
        .poll(
            async () =>
                (await runtime.db.query.feedbacks.findFirst({ where: { comment: { eq: msg } } }))
                    ?.state,
        )
        .toBe('closed')
    expect(
        (await runtime.db.query.feedbacks.findFirst({ where: { comment: { eq: msg } } }))?.revision,
    ).toBe(1)

    const target = await runtime.createUser()
    expect(
        (
            await page.request.patch(`/api/admin/user/${target.id}`, {
                data: { role: 'admin' },
            })
        ).status(),
    ).toBe(204)
    await expect
        .poll(
            async () =>
                (
                    await runtime.db.query.notifications.findFirst({
                        where: { userId: { eq: target.id }, type: { eq: 'user_role_changed' } },
                    })
                )?.id,
        )
        .toBeTruthy()

    await context.clearCookies()
    await openAs(context, goto, target, '/en')
    await expect(page.locator('#notification-button')).toBeVisible()
    await page.locator('#notification-button').click()
    await expect(
        page.getByText(
            labels.notifications.types.user_role_changed.title.replace('{role}', 'admin'),
        ),
    ).toBeVisible()
    await clickBtn(page, labels.notifications.markAsRead)
    await expect
        .poll(
            async () =>
                (
                    await runtime.db.query.notifications.findFirst({
                        where: { userId: { eq: target.id }, type: { eq: 'user_role_changed' } },
                    })
                )?.readAt,
        )
        .toBeTruthy()
})

test('compose and dialog accessibility are checked in a real browser', async ({
    page,
    goto,
    context,
    account,
    runtime,
}) => {
    await openAs(context, goto, account)
    const consent = btn(page, labels.cookie.accept)
    await consent.click()
    await expect(consent).toBeHidden()
    await expectAxeClean(page)
    await addCatalogItem(page, runtime, `Accessible item ${randomUUID()}`)
    await expectAxeClean(page)
    const label = (await entries(page).first().getAttribute('aria-label')) ?? ''
    await page.getByRole('button', { name: labels.reorder.label.replace('{name}', label) }).click()
    await expectAxeClean(page, '[role=menu]')
})
