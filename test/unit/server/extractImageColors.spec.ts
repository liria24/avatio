import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const mocks = vi.hoisted(() => ({
    extractColorsFromImageData: vi.fn(),
    pngRead: vi.fn(),
    warn: vi.fn(),
}))
vi.mock('extract-colors', () => ({ extractColorsFromImageData: mocks.extractColorsFromImageData }))
vi.mock('pngjs/browser', () => ({ PNG: { sync: { read: mocks.pngRead } } }))

const imageBuffer = Buffer.from([1, 2, 3])
const load = async () =>
    (await import('../../../server/utils/setups/extractImageColors')).extractImageColors

describe('extractImageColors', () => {
    beforeEach(() => {
        for (const fn of Object.values(mocks)) fn.mockReset()
        vi.stubGlobal('logger', () => ({ warn: mocks.warn }))
    })
    afterEach(() => {
        vi.resetModules()
        vi.unstubAllGlobals()
    })

    it('filters unsuitable pixels, sorts colors by area and limits the palette to six', async () => {
        const pixels = [240, 40, 40, 255, 40, 180, 80, 255]
        mocks.pngRead.mockReturnValue({ data: Buffer.from(pixels), width: 2, height: 1 })
        mocks.extractColorsFromImageData.mockReturnValue(
            [1, 7, 2, 6, 3, 5, 4].map((area) => ({ hex: `#00000${area}`, area })),
        )
        const result = await (await load())(imageBuffer)
        expect(mocks.pngRead).toHaveBeenCalledWith(imageBuffer)
        expect(mocks.extractColorsFromImageData).toHaveBeenCalledWith(
            { data: new Uint8ClampedArray(pixels), width: 2, height: 1 },
            expect.objectContaining({ pixels: 2 }),
        )
        const { colorValidator } = mocks.extractColorsFromImageData.mock.calls[0]![1] as {
            colorValidator: (r: number, g: number, b: number, alpha: number) => boolean
        }
        expect([
            colorValidator(240, 40, 40, 255),
            colorValidator(240, 40, 40, 0),
            colorValidator(255, 255, 255, 255),
            colorValidator(0, 0, 0, 255),
        ]).toEqual([true, false, false, false])
        expect(result).toEqual({
            colors: ['#000007', '#000006', '#000005', '#000004', '#000003', '#000002'],
            width: 2,
            height: 1,
        })
    })

    it('returns empty metadata and logs a warning when PNG decoding fails', async () => {
        const decodeError = new Error('Invalid PNG')
        mocks.pngRead.mockImplementation(() => {
            throw decodeError
        })
        await expect((await load())(imageBuffer)).resolves.toEqual({
            colors: [],
            width: 0,
            height: 0,
        })
        expect(mocks.warn).toHaveBeenCalledWith('Failed to extract image colors:', decodeError)
    })
})
