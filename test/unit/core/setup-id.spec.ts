import { generateAvailableSetupId, setupPath } from '@avatio/core/setups'

describe('Setup ID policy', () => {
    const policy = { isReserved: (id: string) => id.toLowerCase() === 'settings' }

    it('uses the legacy path for reserved collisions and rejects reserved/existing IDs during generation', async () => {
        expect([setupPath('settings', policy), setupPath('existing', policy)]).toEqual([
            '/setup/settings',
            '/existing',
        ])
        const candidates = ['settings', 'existing', 'new-id']
        await expect(
            generateAvailableSetupId({
                policy,
                repository: { exists: vi.fn(async (id: string) => id === 'existing') },
                generate: () => candidates.shift() ?? 'unused',
            }),
        ).resolves.toBe('new-id')
    })
})
