import { resolveLegalStatus, type LegalDocumentMetadata } from '@avatio/core/legal'

const current: LegalDocumentMetadata[] = (['terms', 'privacy-policy'] as const).map((document) => ({
    document,
    version: '2026-01-01',
    effectiveDate: '2026-01-01',
    sourceRevision: `sha256:${document}`,
    sourceCommit: 'server-commit',
    locale: 'ja',
}))

describe('independent legal acceptance', () => {
    it('decides by document/version, with independent updates, future activation and legacy fallback', () => {
        const now = new Date('2026-02-01T00:00:00Z')
        const accepted = current.map(({ document, version }) => ({ document, version }))
        const initial = resolveLegalStatus(current, [], null, now)
        expect(initial.needsAgreement).toBe(true)
        expect(initial.documents).toMatchObject([
            { document: 'terms', agreement: 'initial' },
            { document: 'privacy-policy', agreement: 'initial' },
        ])
        expect(resolveLegalStatus(current, accepted, null, now).needsAgreement).toBe(false)
        for (const changed of ['terms', 'privacy-policy'] as const) {
            const updated = current.map((d) =>
                d.document === changed
                    ? { ...d, version: '2026-02-01', sourceRevision: 'correction' }
                    : d,
            )
            expect(
                resolveLegalStatus(updated, accepted, null, now)
                    .documents.filter((d) => !d.accepted)
                    .map((d) => d.document),
            ).toEqual([changed])
        }
        expect(
            resolveLegalStatus(
                current.map((d) => ({ ...d, sourceRevision: 'correction' })),
                accepted,
                null,
                now,
            ).needsAgreement,
        ).toBe(false)
        expect(
            resolveLegalStatus(
                current.map((d) => ({ ...d, effectiveDate: '2026-03-01' })),
                [],
                null,
                now,
            ).needsAgreement,
        ).toBe(false)
        expect(
            resolveLegalStatus(current, [], new Date('2026-01-01T00:00:00Z'), now).documents.every(
                (d) => d.legacyAccepted,
            ),
        ).toBe(true)
        const staleLegacy = resolveLegalStatus(current, [], new Date('2025-12-31T23:59:59Z'), now)
        expect(staleLegacy.needsAgreement).toBe(true)
        expect(staleLegacy.documents).toMatchObject([
            { agreement: 'updated' },
            { agreement: 'updated' },
        ])
        expect(
            resolveLegalStatus(current, [{ document: 'terms', version: '2025-01-01' }], null, now)
                .documents,
        ).toMatchObject([
            { document: 'terms', agreement: 'updated' },
            { document: 'privacy-policy', agreement: 'initial' },
        ])
    })
})
