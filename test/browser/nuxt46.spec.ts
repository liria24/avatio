import en from '../../i18n/locales/en-US.json' with { type: 'json' }
import ja from '../../i18n/locales/ja-JP.json' with { type: 'json' }
import { btn, expect, test, waitHydrated } from './fixtures'

for (const [locale, messages] of [
    ['ja', ja],
    ['en', en],
] as const)
    test(`content: owner warning renders and dismisses in ${locale}`, async ({ page, goto }) => {
        const path = locale === 'ja' ? '/faq' : '/en/faq'
        const hydrationErrors: string[] = []
        page.on('console', (m) => {
            if (/hydration.*(?:mismatch|error)/i.test(m.text())) hydrationErrors.push(m.text())
        })
        const res = await page.request.get(path)
        expect(res.status()).toBe(200)
        expect(await res.text()).not.toMatch(/<a[^>]+mailto:[^>]+subject=/)
        await goto(path, { waitUntil: 'hydration' })
        const warning = page.getByRole('link', { name: messages.banner.ownerWarning, exact: true })
        await expect(warning).toBeVisible()
        expect(decodeURIComponent((await warning.getAttribute('href'))!)).toContain(
            `subject=${messages.banner.ownerWarningSubject}`,
        )
        const consent = btn(page, messages.cookie.accept)
        await consent.click()
        await expect(consent).toBeHidden()
        await btn(warning.locator('..'), messages.close).click()
        await expect(warning).toBeHidden()
        await page.reload()
        await waitHydrated(page)
        await expect(warning).toBeHidden()
        expect(hydrationErrors).toEqual([])
    })
