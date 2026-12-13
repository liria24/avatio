import { providerAdmissionOptions, providerAdmissionRules } from '@@/database/schema'
import { writableAppConfigSchema } from '@avatio/core/contracts'
import { and, eq, or, sql } from 'drizzle-orm'

const optionKey = (p: string, f: string, v: string) => JSON.stringify([p, f, v])

export default promiseEventHandler(async ({ db, event }) => {
    const session = await requireAdminSession(event)
    const config = await validateBody(writableAppConfigSchema, { sanitize: true })
    const [registry, existingOptions] = await Promise.all([
        getCatalogProviderRegistry(),
        db.select().from(providerAdmissionOptions),
    ])
    const optionByKey = new Map(
        existingOptions.map((o) => [optionKey(o.providerKey, o.facetKey, o.valueKey), o]),
    )
    const configuredFacets = registry
        .values()
        .flatMap((p) =>
            (p.admission?.facets ?? [])
                .filter((f) => f.discovery === 'configured-only')
                .map((f) => ({ providerKey: p.key, facetKey: f.key })),
        )
    const configuredOptions: (typeof providerAdmissionOptions.$inferInsert)[] = []
    const rules: (typeof providerAdmissionRules.$inferInsert)[] = []
    const seen = new Set<string>()

    for (const input of config.providerAdmissionRules) {
        const provider = registry.get(input.providerKey)
        const facet = provider?.admission?.facets.find((f) => f.key === input.facetKey)
        if (!provider || !facet)
            throw serverError.badRequest({ responseMessage: 'Unknown provider admission facet.' })
        const option =
            facet.discovery === 'observed'
                ? optionByKey.get(optionKey(provider.key, facet.key, input.valueKey))
                : provider.normalizeAdmissionValue?.(facet.key, input.label)
        if (!option)
            throw serverError.badRequest({ responseMessage: 'Unknown provider admission value.' })
        const key = optionKey(provider.key, facet.key, option.valueKey)
        if (seen.has(key))
            throw serverError.badRequest({ responseMessage: 'Duplicate provider admission rule.' })
        seen.add(key)
        const base = { providerKey: provider.key, facetKey: facet.key, valueKey: option.valueKey }
        if (facet.discovery === 'configured-only')
            configuredOptions.push({ ...base, label: option.label })
        rules.push({ ...base, decision: input.decision })
    }

    const queries: Parameters<typeof executeAppBatch>[1] = [db.delete(providerAdmissionRules)]
    if (configuredFacets.length)
        queries.push(
            db
                .delete(providerAdmissionOptions)
                .where(
                    or(
                        ...configuredFacets.map((f) =>
                            and(
                                eq(providerAdmissionOptions.providerKey, f.providerKey),
                                eq(providerAdmissionOptions.facetKey, f.facetKey),
                            ),
                        ),
                    ),
                ),
        )
    if (configuredOptions.length)
        queries.push(
            db
                .insert(providerAdmissionOptions)
                .values(configuredOptions)
                .onConflictDoUpdate({
                    target: [
                        providerAdmissionOptions.providerKey,
                        providerAdmissionOptions.facetKey,
                        providerAdmissionOptions.valueKey,
                    ],
                    set: { label: sql`excluded.label`, lastSeenAt: new Date() },
                }),
        )
    if (rules.length) queries.push(db.insert(providerAdmissionRules).values(rules))
    await executeAppBatch(db, queries)
    await createAuditLog(db, {
        userId: session?.user?.id ?? null,
        action: 'config_update',
        targetType: 'config',
        targetId: 'provider-admission',
        details: JSON.stringify({ ruleCount: rules.length }),
    })
    return readAppConfig(db, event)
})
