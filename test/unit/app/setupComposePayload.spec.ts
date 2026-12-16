import { createDefaultSetupComposeForm, type SetupDraftContent } from '@avatio/core/setups'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
    buildDraftImageMetadata,
    buildSetupPublishPayload,
    mapSetupToDraftContent,
    normalizeDraftFormValues,
} from '../../../app/utils/setupComposePayload'
import type { Setup } from '../../../shared/types/database'

describe('setupComposePayload', () => {
    afterEach(() => vi.restoreAllMocks())

    it('builds image metadata keyed by url with fallback ids and normalizes draft form values', () => {
        const uuid = '00000000-0000-4000-8000-000000000099'
        vi.spyOn(crypto, 'randomUUID').mockReturnValue(uuid)
        const imgA = {
            id: 'img-a',
            objectKey: 'setup/user/a.png',
            width: 800,
            height: 600,
            themeColors: ['#ffffff'],
        }
        const content: SetupDraftContent = {
            ...createDefaultSetupComposeForm(),
            name: 'Normalized',
            images: ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png'],
            imageMetadata: { 'https://cdn.example.com/a.png': imgA },
            items: [
                {
                    itemId: 'item-1',
                    category: 'avatar',
                    note: '',
                    unsupported: false,
                    shapekeys: [],
                },
                {
                    id: 'existing-entry-id',
                    itemId: 'item-2',
                    category: 'hair',
                    note: 'note',
                    unsupported: true,
                    shapekeys: [{ name: 'bangs', value: 0.5 }],
                },
            ],
        }
        expect(buildDraftImageMetadata(content)).toEqual({
            'https://cdn.example.com/a.png': imgA,
            'https://cdn.example.com/b.png': { id: uuid },
        })
        const normalized = normalizeDraftFormValues(content)
        expect('imageMetadata' in normalized).toBe(false)
        expect(normalized.points).toEqual([])
        expect(normalized.items).toEqual([
            {
                id: uuid,
                itemId: 'item-1',
                category: 'avatar',
                note: '',
                unsupported: false,
                shapekeys: [],
            },
            {
                id: 'existing-entry-id',
                itemId: 'item-2',
                category: 'hair',
                note: 'note',
                unsupported: true,
                shapekeys: [{ name: 'bangs', value: 0.5 }],
            },
        ])
    })

    it('maps a persisted setup record into draft content and builds the publish payload', () => {
        const url = 'https://cdn.example.com/1.png'
        const setup = {
            id: 'setup-1',
            createdAt: new Date('2026-01-01T00:00:00Z'),
            updatedAt: new Date('2026-01-02T00:00:00Z'),
            public: false,
            name: 'My Setup',
            description: null,
            user: { id: 'user-1', username: 'owner', name: 'Owner', image: null },
            images: [
                {
                    id: 'img-1',
                    position: 0,
                    objectKey: 'setup/owner/1.png',
                    width: 1024,
                    height: 768,
                    themeColors: null,
                    contentType: 'image/png',
                    size: 12345,
                    etag: null,
                    url,
                },
            ],
            tags: ['vrchat'],
            coauthors: [
                {
                    note: null,
                    user: { id: 'user-2', username: 'coauthor', name: 'Coauthor', image: null },
                },
            ],
            entries: [
                {
                    id: 'entry-1',
                    category: 'avatar',
                    note: null,
                    unsupported: false,
                    shapekeys: [{ name: 'blink', value: 1 }],
                    catalogItem: {
                        id: 'item-1',
                        name: 'Avatar Item',
                        image: null,
                        category: 'avatar',
                        primarySource: null,
                    },
                },
            ],
            points: [{ id: 'p-1', imageId: 'img-1', entryId: 'entry-1', x: 0.5, y: 0.5 }],
        } as unknown as Setup
        expect(mapSetupToDraftContent(setup)).toEqual({
            public: false,
            name: 'My Setup',
            description: '',
            images: [url],
            tags: ['vrchat'],
            coauthors: [{ userId: 'user-2', username: 'coauthor', note: '' }],
            items: [
                {
                    id: 'entry-1',
                    itemId: 'item-1',
                    category: 'avatar',
                    note: '',
                    unsupported: false,
                    shapekeys: [{ name: 'blink', value: 1 }],
                },
            ],
            points: [{ id: 'p-1', imageId: 'img-1', entryId: 'entry-1', x: 0.5, y: 0.5 }],
            imageMetadata: {
                [url]: {
                    id: 'img-1',
                    objectKey: 'setup/owner/1.png',
                    contentType: 'image/png',
                    size: 12345,
                    etag: undefined,
                    width: 1024,
                    height: 768,
                    themeColors: null,
                },
            },
        })

        const form = {
            ...createDefaultSetupComposeForm(),
            public: true,
            name: 'Published Setup',
            description: 'Desc',
            images: [url],
            tags: ['avatar', 'cute'],
            coauthors: [
                { userId: 'u-1', username: 'first', note: 'Hair' },
                { userId: 'u-2', username: 'second', note: '' },
            ],
        }
        const imageMetadata = {
            [url]: { id: 'img-1', objectKey: 'setup/1.png', width: 500, height: 500 },
        }
        expect(buildSetupPublishPayload(form, imageMetadata)).toEqual({
            public: true,
            name: 'Published Setup',
            description: 'Desc',
            items: [],
            images: [url],
            imageMetadata,
            points: [],
            tags: [{ tag: 'avatar' }, { tag: 'cute' }],
            coauthors: [
                { userId: 'u-1', note: 'Hair' },
                { userId: 'u-2', note: undefined },
            ],
        })
        expect(buildSetupPublishPayload(form, imageMetadata, false)).not.toHaveProperty('points')
    })
})
