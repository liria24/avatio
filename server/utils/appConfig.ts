import type { AppConfig } from '@avatio/core/contracts'
import { asc } from 'drizzle-orm'
import type { H3Event } from 'nitro/h3'
import { providerAdmissionOptions, providerAdmissionRules } from '~~/database/schema'

export const getMaintenanceFlag = (event?: H3Event) =>
    getFeatureFlags(event).isEnabled('maintenance')

const admissionKey = (providerKey: string, facetKey: string, valueKey: string) =>
    JSON.stringify([providerKey, facetKey, valueKey])

export const readAppConfig = async (db: AppDatabase, event: H3Event): Promise<AppConfig> => {
    const [options, rules, registry, isMaintenance] = await Promise.all([
        db
            .select()
            .from(providerAdmissionOptions)
            .orderBy(
                asc(providerAdmissionOptions.providerKey),
                asc(providerAdmissionOptions.facetKey),
                asc(providerAdmissionOptions.label),
            ),
        db.select().from(providerAdmissionRules),
        getCatalogProviderRegistry(),
        getMaintenanceFlag(event),
    ])
    const decisions = new Map(
        rules.map((r) => [admissionKey(r.providerKey, r.facetKey, r.valueKey), r.decision]),
    )
    return {
        providerAdmissions: registry.values().flatMap((provider) =>
            provider.admission
                ? [
                      {
                          providerKey: provider.key,
                          match: provider.admission.match,
                          facets: provider.admission.facets.map((facet) => ({
                              ...facet,
                              options: options
                                  .filter(
                                      (o) =>
                                          o.providerKey === provider.key &&
                                          o.facetKey === facet.key,
                                  )
                                  .map((o) => ({
                                      valueKey: o.valueKey,
                                      label: o.label,
                                      decision:
                                          decisions.get(
                                              admissionKey(o.providerKey, o.facetKey, o.valueKey),
                                          ) ?? null,
                                      firstSeenAt: o.firstSeenAt.toISOString(),
                                      lastSeenAt: o.lastSeenAt.toISOString(),
                                  })),
                          })),
                      },
                  ]
                : [],
        ),
        isMaintenance,
    }
}
