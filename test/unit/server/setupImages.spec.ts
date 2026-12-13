import {
    isOwnedAvatarUrl,
    isUserAvatarImageKey,
    isUserSetupImageKey,
} from '../../../server/utils/setups/images'

describe('setup and avatar image key ownership', () => {
    it('accepts only strict single-segment setup image keys for the user', () => {
        expect(isUserSetupImageKey('setup/user-1/image.jpg', 'user-1')).toBe(true)
        expect(isUserSetupImageKey('setup/user-1/abc_123.webp', 'user-1')).toBe(true)
        expect(isUserSetupImageKey('setup/user-2/image.jpg', 'user-1')).toBe(false)
        expect(isUserSetupImageKey('setup/user-11/image.jpg', 'user-1')).toBe(false)
        expect(isUserSetupImageKey('setup/user-1/../user-2/image.jpg', 'user-1')).toBe(false)
        expect(isUserSetupImageKey('setup/user-1/nested/image.jpg', 'user-1')).toBe(false)
        expect(isUserSetupImageKey('setup/user-1/image.svg', 'user-1')).toBe(false)
    })

    it('accepts only strict single-segment avatar image keys for the user', () => {
        expect(isUserAvatarImageKey('avatar/user-1/avatar.png', 'user-1')).toBe(true)
        expect(isUserAvatarImageKey('avatar/user-2/avatar.png', 'user-1')).toBe(false)
        expect(isUserAvatarImageKey('avatar/user-1/../user-2/avatar.png', 'user-1')).toBe(false)
        expect(isUserAvatarImageKey('avatar/user-1/sub/avatar.png', 'user-1')).toBe(false)
        expect(isUserAvatarImageKey('setup/user-1/avatar.png', 'user-1')).toBe(false)
    })

    it('verifies owned avatar URLs against storage origin, key pattern, and metadata', async () => {
        const storage = {
            url: vi.fn(async (key: string) => `https://images.example.com/${key}`),
            head: vi.fn(async (key: string) => ({
                key,
                size: 123,
                metadata: { uploaderId: 'user-1' },
            })),
        } as unknown as ReturnType<typeof useServerFiles>

        await expect(
            isOwnedAvatarUrl('https://images.example.com/avatar/user-1/abc.jpg', 'user-1', storage),
        ).resolves.toBe(true)
        await expect(
            isOwnedAvatarUrl('https://evil.example.com/avatar/user-1/abc.jpg', 'user-1', storage),
        ).resolves.toBe(false)
        await expect(isOwnedAvatarUrl('javascript:alert(1)', 'user-1', storage)).resolves.toBe(
            false,
        )
        await expect(
            isOwnedAvatarUrl(
                'https://images.example.com/avatar/user-1/../user-2/abc.jpg',
                'user-1',
                storage,
            ),
        ).resolves.toBe(false)
        await expect(
            isOwnedAvatarUrl('https://images.example.com/avatar/user-2/abc.jpg', 'user-1', storage),
        ).resolves.toBe(false)
    })
})
