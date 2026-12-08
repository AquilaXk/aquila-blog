/**
 * Build-time image dimension probe and 16x12 WebP data URI LQIP generator for static posts.
 */
import fs from "node:fs"
import sharp from "sharp"

// 근거·제약 고정 값: 비신뢰/대용량 이미지 디코딩 폭탄 방어를 위한 파일 바이트·픽셀 상한이다.
export const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024
export const MAX_IMAGE_PIXELS = 40_000_000
export const MAX_IMAGE_DIMENSION_PX = 12_000

// 임의·조정 가능 값: LQIP 16x12 저화질 WebP 블러 플레이스홀더 해상도와 품질.
export const LQIP_MAX_WIDTH = 16
export const LQIP_MAX_HEIGHT = 12
const LQIP_WEBP_QUALITY = 25

/**
 * Probes an image Buffer safely and computes width, height, and a 16x12 WebP data URI LQIP.
 *
 * @param {Buffer | Uint8Array} buffer
 * @returns {Promise<{ width: number, height: number, blurDataUrl: string | null } | null>}
 */
export const computeStaticImageMetadataFromBuffer = async (buffer) => {
  if (!buffer || buffer.byteLength <= 0 || buffer.byteLength > MAX_IMAGE_FILE_BYTES) {
    return null
  }

  try {
    const pipeline = sharp(buffer, {
      limitInputPixels: MAX_IMAGE_PIXELS,
      failOn: "error",
    })
    const meta = await pipeline.metadata()
    const width = Number(meta.width ?? 0)
    const height = Number(meta.height ?? 0)
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      width > MAX_IMAGE_DIMENSION_PX ||
      height > MAX_IMAGE_DIMENSION_PX ||
      width * height > MAX_IMAGE_PIXELS
    ) {
      return null
    }

    const lqipBuffer = await pipeline
      .rotate()
      .resize(LQIP_MAX_WIDTH, LQIP_MAX_HEIGHT, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: LQIP_WEBP_QUALITY, effort: 4 })
      .toBuffer()

    const blurDataUrl = `data:image/webp;base64,${lqipBuffer.toString("base64")}`
    return { width, height, blurDataUrl }
  } catch {
    return null
  }
}

/**
 * Probes an image file safely and computes width, height, and a 16x12 WebP data URI LQIP.
 *
 * @param {string} filePath
 * @returns {Promise<{ width: number, height: number, blurDataUrl: string | null } | null>}
 */
export const computeStaticImageMetadata = async (filePath) => {
  if (!fs.existsSync(filePath)) return null
  const stat = fs.lstatSync(filePath)
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_IMAGE_FILE_BYTES) {
    return null
  }
  return computeStaticImageMetadataFromBuffer(fs.readFileSync(filePath))
}
