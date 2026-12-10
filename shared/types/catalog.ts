import type { ItemCategory, SourceAvailability } from '@avatio/core/catalog'

export interface CatalogPublisherView {
    id: string
    providerKey: string
    externalId: string
    canonicalUrl: string
    name: string
    image: string | null
    providerVerified: boolean
}

export interface CatalogSourceView {
    id: string
    providerKey: string
    externalId: string
    canonicalUrl: string
    availability: SourceAvailability
    syncState: 'fresh' | 'stale' | 'syncing' | 'error'
    price: string | null
    popularityCount: number | null
    publisher: CatalogPublisherView | null
    forks?: number
    version?: string
    contributors?: { name: string; avatarUrl?: string }[]
}

export interface CatalogItemView {
    id: string
    createdAt: string
    updatedAt: string
    name: string
    displayNameOverride: string | null
    category: ItemCategory
    image: string | null
    nsfw: boolean
    primarySource: CatalogSourceView | null
}

export interface AdminCatalogItemView extends CatalogItemView {
    manualCategoryOverride: ItemCategory | null
}

export interface SetupEntryView {
    id: string
    position: number
    catalogItem: CatalogItemView
    category: ItemCategory
    categoryOverride: ItemCategory | null
    unsupported: boolean
    note: string | null
    shapekeys: { name: string; value: number }[]
}
