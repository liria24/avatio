const maintenancePagePath = '/on-maintenance'
const localizedPaths = new Set(prefixedI18nLocales.map((l) => `/${l}${maintenancePagePath}`))
const localeSet = new Set<string>(prefixedI18nLocales)

export const normalizeMaintenancePath = (pathWithQuery: string) => {
    const path = pathWithQuery.split('?')[0] || '/'
    return path.length > 1 ? path.replace(/\/+$/, '') : path
}

export const isMaintenancePagePath = (path: string) => {
    const normalized = normalizeMaintenancePath(path)
    return normalized === maintenancePagePath || localizedPaths.has(normalized)
}

const getLocalePrefix = (path: string) => {
    const locale = normalizeMaintenancePath(path).split('/')[1]
    return locale && localeSet.has(locale) ? locale : undefined
}

export const getMaintenancePagePath = (path: string) => {
    const locale = getLocalePrefix(path)
    return locale ? `/${locale}${maintenancePagePath}` : maintenancePagePath
}

export const getMaintenanceExitPath = (path: string) => {
    const locale = getLocalePrefix(path)
    return locale ? `/${locale}` : '/'
}
