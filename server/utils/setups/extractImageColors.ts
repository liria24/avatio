import { extractColorsFromImageData } from 'extract-colors'
import { PNG } from 'pngjs/browser'

const log = logger('extractImageColors')

interface ExtractedImageColors {
    colors: string[]
    width: number
    height: number
}

const extractImageColorsFromPng = (pngBytes: ArrayBuffer | Uint8Array): ExtractedImageColors => {
    const image = PNG.sync.read(
        Buffer.from(pngBytes instanceof ArrayBuffer ? new Uint8Array(pngBytes) : pngBytes),
    )
    const colors = extractColorsFromImageData(
        { data: new Uint8ClampedArray(image.data), width: image.width, height: image.height },
        {
            pixels: image.width * image.height,
            saturationDistance: 0.5,
            lightnessDistance: 0.65,
            hueDistance: 0.3,
            colorValidator: (r, g, b, a) =>
                a >= 128 &&
                !(Math.max(r, g, b) - Math.min(r, g, b) < 18 && r > 235 && g > 235 && b > 235) &&
                !(r < 18 && g < 18 && b < 18),
        },
    )
    return {
        colors: colors
            .sort((a, b) => b.area - a.area)
            .slice(0, 6)
            .map((c) => c.hex),
        width: image.width,
        height: image.height,
    }
}

export const extractImageColors = async (
    image: ArrayBuffer | Uint8Array,
): Promise<ExtractedImageColors> => {
    try {
        return extractImageColorsFromPng(image)
    } catch (error) {
        log.warn('Failed to extract image colors:', error)
        return { colors: [], width: 0, height: 0 }
    }
}
