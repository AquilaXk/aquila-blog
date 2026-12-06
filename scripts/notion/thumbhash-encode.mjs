/**
 * Ported from evanw/thumbhash (https://github.com/evanw/thumbhash)
 * Copyright (c) 2023 Evan Wallace
 * Licensed under the MIT License. See THIRD_PARTY_NOTICES.md ("ThumbHash").
 *
 * Build-time image dimension probe and ThumbHash encoder for static posts.
 */
import fs from "node:fs"
import sharp from "sharp"

// 근거·제약 고정 값: 비신뢰/대용량 이미지 디코딩 폭탄 방어를 위한 파일 바이트·픽셀 상한이다.
export const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024
export const MAX_IMAGE_PIXELS = 40_000_000
export const MAX_IMAGE_DIMENSION_PX = 12_000
const THUMBHASH_MAX_DIM = 100

/**
 * Encodes an RGBA image (w <= 100, h <= 100) into a compact ThumbHash Uint8Array.
 *
 * @param {number} w
 * @param {number} h
 * @param {Uint8Array | Uint8ClampedArray} rgba
 * @returns {Uint8Array}
 */
export const rgbaToThumbHash = (w, h, rgba) => {
  if (w > THUMBHASH_MAX_DIM || h > THUMBHASH_MAX_DIM) {
    throw new Error(`${w}x${h} does not fit in ${THUMBHASH_MAX_DIM}x${THUMBHASH_MAX_DIM}`)
  }
  const { PI, round, max, cos, abs } = Math

  let avgR = 0
  let avgG = 0
  let avgB = 0
  let avgA = 0
  for (let i = 0, j = 0; i < w * h; i += 1, j += 4) {
    const alpha = rgba[j + 3] / 255
    avgR += (alpha / 255) * rgba[j]
    avgG += (alpha / 255) * rgba[j + 1]
    avgB += (alpha / 255) * rgba[j + 2]
    avgA += alpha
  }
  if (avgA > 0) {
    avgR /= avgA
    avgG /= avgA
    avgB /= avgA
  }

  const hasAlpha = avgA < w * h
  const lLimit = hasAlpha ? 5 : 7
  const lx = max(1, round((lLimit * w) / max(w, h)))
  const ly = max(1, round((lLimit * h) / max(w, h)))
  const l = new Float32Array(w * h)
  const p = new Float32Array(w * h)
  const q = new Float32Array(w * h)
  const a = new Float32Array(w * h)

  for (let i = 0, j = 0; i < w * h; i += 1, j += 4) {
    const alpha = rgba[j + 3] / 255
    const r = avgR * (1 - alpha) + (alpha / 255) * rgba[j]
    const g = avgG * (1 - alpha) + (alpha / 255) * rgba[j + 1]
    const b = avgB * (1 - alpha) + (alpha / 255) * rgba[j + 2]
    l[i] = (r + g + b) / 3
    p[i] = (r + g) / 2 - b
    q[i] = r - g
    a[i] = alpha
  }

  /**
   * @param {Float32Array} channel
   * @param {number} nx
   * @param {number} ny
   * @returns {[number, number[], number]}
   */
  const encodeChannel = (channel, nx, ny) => {
    let dc = 0
    /** @type {number[]} */
    const ac = []
    let scale = 0
    const fx = new Float32Array(w)
    for (let cy = 0; cy < ny; cy += 1) {
      for (let cx = 0; cx * ny < nx * (ny - cy); cx += 1) {
        let f = 0
        for (let x = 0; x < w; x += 1) {
          fx[x] = cos((PI / w) * cx * (x + 0.5))
        }
        for (let y = 0; y < h; y += 1) {
          const fy = cos((PI / h) * cy * (y + 0.5))
          for (let x = 0; x < w; x += 1) {
            f += channel[x + y * w] * fx[x] * fy
          }
        }
        f /= w * h
        if (cx > 0 || cy > 0) {
          ac.push(f)
          scale = max(scale, abs(f))
        } else {
          dc = f
        }
      }
    }
    if (scale > 0) {
      for (let i = 0; i < ac.length; i += 1) {
        ac[i] = 0.5 + (0.5 / scale) * ac[i]
      }
    }
    return [dc, ac, scale]
  }

  const [lDc, lAc, lScale] = encodeChannel(l, max(3, lx), max(3, ly))
  const [pDc, pAc, pScale] = encodeChannel(p, 3, 3)
  const [qDc, qAc, qScale] = encodeChannel(q, 3, 3)
  /** @type {[number, number[], number]} */
  const [aDc, aAc, aScale] = hasAlpha ? encodeChannel(a, 5, 5) : [1, [], 0]

  const isLandscape = w > h
  const header24 =
    round(63 * lDc) |
    (round(31.5 + 31.5 * pDc) << 6) |
    (round(31.5 + 31.5 * qDc) << 12) |
    (round(31 * lScale) << 18) |
    ((hasAlpha ? 1 : 0) << 23)
  const header16 =
    (isLandscape ? ly : lx) |
    (round(63 * pScale) << 3) |
    (round(63 * qScale) << 9) |
    ((isLandscape ? 1 : 0) << 15)
  const hash = [
    header24 & 255,
    (header24 >> 8) & 255,
    (header24 >> 16) & 255,
    header16 & 255,
    (header16 >> 8) & 255,
  ]
  const acStart = hasAlpha ? 6 : 5
  let acIndex = 0
  if (hasAlpha) {
    hash.push(round(15 * aDc) | (round(15 * aScale) << 4))
  }
  for (const ac of hasAlpha ? [lAc, pAc, qAc, aAc] : [lAc, pAc, qAc]) {
    for (const f of ac) {
      hash[acStart + (acIndex >> 1)] =
        (hash[acStart + (acIndex >> 1)] || 0) | (round(15 * f) << ((acIndex & 1) << 2))
      acIndex += 1
    }
  }
  return new Uint8Array(hash)
}

/**
 * Probes an image Buffer safely and computes width, height, and base64 ThumbHash.
 *
 * @param {Buffer | Uint8Array} buffer
 * @returns {Promise<{ width: number, height: number, thumbHash: string | null } | null>}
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

    const { data, info } = await pipeline
      .rotate()
      .resize(THUMBHASH_MAX_DIM, THUMBHASH_MAX_DIM, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .toColorspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })

    if (info.channels !== 4) {
      return null
    }

    const thumbHashBytes = rgbaToThumbHash(info.width, info.height, new Uint8Array(data))
    const thumbHash = Buffer.from(thumbHashBytes).toString("base64")
    return { width, height, thumbHash }
  } catch {
    return null
  }
}

/**
 * Probes an image file safely and computes width, height, and base64 ThumbHash.
 *
 * @param {string} filePath
 * @returns {Promise<{ width: number, height: number, thumbHash: string | null } | null>}
 */
export const computeStaticImageMetadata = async (filePath) => {
  if (!fs.existsSync(filePath)) return null
  const stat = fs.lstatSync(filePath)
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_IMAGE_FILE_BYTES) {
    return null
  }
  return computeStaticImageMetadataFromBuffer(fs.readFileSync(filePath))
}
