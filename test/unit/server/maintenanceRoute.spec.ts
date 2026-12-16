import { describe, expect, it } from 'vite-plus/test'

import {
    getMaintenanceExitPath,
    getMaintenancePagePath,
    isMaintenancePagePath,
    normalizeMaintenancePath,
} from '../../../server/utils/maintenanceRoute'

describe('maintenanceRoute', () => {
    it('normalizes paths, detects maintenance pages, and preserves locale prefixes', () => {
        expect(
            ['/on-maintenance/?foo=bar', '/en/on-maintenance/', '/'].map(normalizeMaintenancePath),
        ).toEqual(['/on-maintenance', '/en/on-maintenance', '/'])
        expect(
            [
                '/on-maintenance',
                '/on-maintenance/',
                '/en/on-maintenance',
                '/en/on-maintenance/?foo=bar',
                '/fr/on-maintenance',
                '/items',
            ].map(isMaintenancePagePath),
        ).toEqual([true, true, true, true, false, false])
        expect(['/items', '/en/items', '/fr/items'].map(getMaintenancePagePath)).toEqual([
            '/on-maintenance',
            '/en/on-maintenance',
            '/on-maintenance',
        ])
        expect(['/on-maintenance', '/en/on-maintenance'].map(getMaintenanceExitPath)).toEqual([
            '/',
            '/en',
        ])
    })
})
