import { parseURL } from 'ufo'

export const useLinkAttributes = (url: string) => {
    const host = parseURL(url).host?.toLowerCase()
    const mapping = host ? useAppConfig().links.find((link) => link.pattern.test(host)) : undefined
    return {
        label: mapping?.label || null,
        icon: mapping?.icon || 'mingcute:link-fill',
        iconSize: mapping?.iconSize || 20,
    }
}
