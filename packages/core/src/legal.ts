import { z } from 'zod'

export const legalDocuments = ['terms', 'privacy-policy'] as const
export type LegalDocument = (typeof legalDocuments)[number]

export const legalVersionSchema = z.object({
    version: z.string().min(1),
    effectiveDate: z.iso.date(),
})

export interface LegalDocumentMetadata extends z.infer<typeof legalVersionSchema> {
    document: LegalDocument
    sourceRevision: string
    sourceCommit?: string
    locale: string
}

export interface LegalDocumentStatus extends LegalDocumentMetadata {
    active: boolean
    accepted: boolean
    legacyAccepted: boolean
    agreement: 'initial' | 'updated' | null
}

export interface LegalStatus {
    needsAgreement: boolean
    documents: LegalDocumentStatus[]
}

export const resolveLegalStatus = (
    documents: readonly LegalDocumentMetadata[],
    acceptances: readonly { document: LegalDocument; version: string }[],
    legacyAcceptedAt: Date | null,
    now = new Date(),
): LegalStatus => {
    const statuses = documents.map((document): LegalDocumentStatus => {
        const recorded = acceptances.filter((a) => a.document === document.document)
        const accepted = recorded.some((a) => a.version === document.version)
        const effectiveAt = new Date(`${document.effectiveDate}T00:00:00.000Z`)
        const legacyAccepted =
            !accepted && Boolean(legacyAcceptedAt && legacyAcceptedAt >= effectiveAt)
        const active = now >= effectiveAt
        return {
            ...document,
            active,
            accepted: accepted || legacyAccepted,
            legacyAccepted,
            agreement:
                !active || accepted || legacyAccepted
                    ? null
                    : recorded.length || legacyAcceptedAt
                      ? 'updated'
                      : 'initial',
        }
    })
    return {
        needsAgreement: statuses.some((s) => s.active && !s.accepted),
        documents: statuses,
    }
}

export const legalAcceptanceInputSchema = z.object({
    document: z.enum(legalDocuments),
    version: z.string().min(1),
    sourceRevision: z.string().min(1),
})

/** Client identities are preconditions only; persisted identities come from the content source. */
export const resolveLegalAcceptances = (
    current: readonly LegalDocumentMetadata[],
    requested: readonly z.infer<typeof legalAcceptanceInputSchema>[],
    now = new Date(),
) =>
    requested.map((input) => {
        const doc = current.find((c) => c.document === input.document)
        if (
            !doc ||
            doc.version !== input.version ||
            doc.sourceRevision !== input.sourceRevision ||
            new Date(`${doc.effectiveDate}T00:00:00.000Z`) > now
        )
            throw new Error('Legal document changed or is not yet effective. Review it again.')
        return {
            document: doc.document,
            version: doc.version,
            sourceRevision: doc.sourceRevision,
            sourceCommit: doc.sourceCommit ?? null,
            sourceLocale: doc.locale,
            acceptedAt: now,
        }
    })
