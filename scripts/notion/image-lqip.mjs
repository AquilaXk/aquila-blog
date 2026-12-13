/**
 * Build-time image dimension probe and 16x12 WebP data URI LQIP generator for static posts.
 */
import fs from "node:fs"
import os from "node:os"
import sharp from "sharp"

// 근거·제약 고정 값: 비신뢰/대용량 이미지 디코딩 폭탄 방어를 위한 파일 바이트·픽셀 상한이다.
export const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024
export const MAX_IMAGE_PIXELS = 40_000_000
export const MAX_IMAGE_DIMENSION_PX = 12_000
const MAX_JPEG_SEGMENTS = 1024

// 임의·조정 가능 값: LQIP 16x12 저화질 WebP 블러 플레이스홀더 해상도와 품질.
export const LQIP_MAX_WIDTH = 16
export const LQIP_MAX_HEIGHT = 12
const LQIP_WEBP_QUALITY = 25

/**
 * Validates pixel dimensions strictly against configured bounds.
 *
 * @param {number} width
 * @param {number} height
 */
const isValidImageDimensions = (width, height) =>
  Number.isInteger(width) &&
  Number.isInteger(height) &&
  width > 0 &&
  height > 0 &&
  width <= MAX_IMAGE_DIMENSION_PX &&
  height <= MAX_IMAGE_DIMENSION_PX &&
  width * height <= MAX_IMAGE_PIXELS

/**
 * Pre-validates PNG/JPEG/WebP/GIF magic bytes and pixel dimensions with integer word reads
 * before handing untrusted buffers to native `sharp` decoders.
 *
 * @param {Buffer} buf
 * @returns {{ ok: true, width: number, height: number } | { ok: false } | { ok: "delegate" }}
 */
export const probeImageHeaderDimensions = (buf) => {
  const len = buf.byteLength
  if (len < 10) return { ok: false }

  const sig4 = buf.readUInt32BE(0)

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR
  if (sig4 === 0x89504e47) {
    if (len < 24 || buf.readUInt32BE(4) !== 0x0d0a1a0a || buf.readUInt32BE(12) !== 0x49484452) {
      return { ok: false }
    }
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    return isValidImageDimensions(width, height) ? { ok: true, width, height } : { ok: false }
  }

  // GIF: GIF87a / GIF89a
  if (sig4 === 0x47494638) {
    const ver = buf.readUInt16BE(4)
    if (ver !== 0x3761 && ver !== 0x3961) return { ok: false }
    const width = buf.readUInt16LE(6)
    const height = buf.readUInt16LE(8)
    return isValidImageDimensions(width, height) ? { ok: true, width, height } : { ok: false }
  }

  // WebP: RIFF .... WEBP
  if (sig4 === 0x52494646) {
    if (len < 25 || buf.readUInt32BE(8) !== 0x57454250) return { ok: false }
    const chunkTag = buf.readUInt32BE(12)
    if (chunkTag === 0x56503820) {
      // VP8 (lossy) requires 30 bytes
      if (len < 30 || buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return { ok: false }
      const width = buf.readUInt16LE(26) & 0x3fff
      const height = buf.readUInt16LE(28) & 0x3fff
      return isValidImageDimensions(width, height) ? { ok: true, width, height } : { ok: false }
    }
    if (chunkTag === 0x5650384c) {
      // VP8L (lossless) requires 25 bytes (offset 21..24)
      if (buf[20] !== 0x2f) return { ok: false }
      const bits = buf.readUInt32LE(21)
      const width = (bits & 0x3fff) + 1
      const height = ((bits >>> 14) & 0x3fff) + 1
      return isValidImageDimensions(width, height) ? { ok: true, width, height } : { ok: false }
    }
    if (chunkTag === 0x56503858) {
      // VP8X (extended) requires 30 bytes (offset 24..29)
      if (len < 30) return { ok: false }
      const width = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1
      const height = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1
      return isValidImageDimensions(width, height) ? { ok: true, width, height } : { ok: false }
    }
    return { ok: false }
  }

  // JPEG: FF D8
  if ((sig4 >>> 16) === 0xffd8) {
    let pos = 2
    let segments = 0
    while (pos + 1 < len && segments < MAX_JPEG_SEGMENTS) {
      segments += 1
      if (buf[pos] !== 0xff) return { ok: false }
      while (pos < len && buf[pos] === 0xff) pos += 1
      if (pos >= len) break
      const marker = buf[pos]
      pos += 1
      if (marker === 0xd9 || marker === 0xda) break // EOI / SOS
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue // standalone markers
      if (pos + 1 >= len) return { ok: false }
      const segLen = buf.readUInt16BE(pos)
      if (segLen < 2 || pos + segLen > len) return { ok: false }
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSof) {
        if (segLen < 7) return { ok: false }
        const height = buf.readUInt16BE(pos + 3)
        const width = buf.readUInt16BE(pos + 5)
        return isValidImageDimensions(width, height) ? { ok: true, width, height } : { ok: false }
      }
      pos += segLen
    }
    return { ok: false }
  }

  // ISO BMFF (AVIF / HEIF): allow sharp to validate when `ftyp` box is present at offset 4.
  if (len >= 12 && buf.readUInt32BE(4) === 0x66747970) {
    return { ok: "delegate" }
  }

  return { ok: false }
}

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
  const nodeBuf = Buffer.isBuffer(buffer)
    ? buffer
    : Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength)

  const headerProbe = probeImageHeaderDimensions(nodeBuf)
  if (headerProbe.ok === false) {
    return null
  }

  try {
    const pipeline = sharp(nodeBuf, {
      limitInputPixels: MAX_IMAGE_PIXELS,
      failOn: "error",
    })
    const meta = await pipeline.metadata()
    const width = Number(meta.width ?? 0)
    const height = Number(meta.height ?? 0)
    if (!isValidImageDimensions(width, height)) {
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

// Arbitrary/tunable extra chunk size if file grows concurrently after fstat.
const READ_OVERFLOW_CHUNK_BYTES = 64 * 1024
const EOF_PROBE_BYTE = Buffer.alloc(1)

const NOT_REGULAR_OPEN_CODES = new Set([
  "ELOOP",
  "EISDIR",
  "ENOTDIR",
  "ENXIO",
  "EOPNOTSUPP",
  "ENOTSUP",
])
const NOT_REGULAR_OPEN_ERRNOS = new Set(
  [os.constants.errno.EOPNOTSUPP, os.constants.errno.ENOTSUP, os.constants.errno.ENXIO]
    .filter((code) => Number.isInteger(code))
    .map((code) => -code)
)

/**
 * Opens a local regular file once without following symlinks (`O_NOFOLLOW`) and reads its
 * bytes under a strict upper bound directly into a single pre-sized buffer.
 *
 * @param {string} filePath
 * @param {number} [maxBytes]
 * @returns {{ status: "ok", buffer: Buffer } | { status: "missing" } | { status: "not_regular" } | { status: "invalid" }}
 */
export const readBoundedRegularFileBuffer = (filePath, maxBytes = MAX_IMAGE_FILE_BYTES) => {
  if (typeof maxBytes !== "number" || !Number.isFinite(maxBytes) || maxBytes <= 0) {
    return { status: "invalid" }
  }
  const openFlags =
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)
  let fd
  try {
    fd = fs.openSync(filePath, openFlags)
  } catch (error) {
    if (error?.code === "ENOENT") return { status: "missing" }
    if (NOT_REGULAR_OPEN_CODES.has(error?.code) || NOT_REGULAR_OPEN_ERRNOS.has(error?.errno)) {
      return { status: "not_regular" }
    }
    throw error
  }

  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) {
      return { status: "not_regular" }
    }
    if (stat.size <= 0 || stat.size > maxBytes) {
      return { status: "invalid" }
    }

    const expectedSize = stat.size
    const target = Buffer.allocUnsafe(expectedSize)
    let totalBytes = 0

    while (totalBytes < expectedSize) {
      const bytesRead = fs.readSync(fd, target, totalBytes, expectedSize - totalBytes, null)
      if (bytesRead === 0) break
      totalBytes += bytesRead
    }

    if (totalBytes <= 0) {
      return { status: "invalid" }
    }

    // Probe for concurrent growth beyond stat.size with a 1-byte check before allocating overflow chunks.
    if (totalBytes === expectedSize) {
      const firstExtra = fs.readSync(fd, EOF_PROBE_BYTE, 0, 1, null)
      if (firstExtra > 0) {
        totalBytes += firstExtra
        if (totalBytes > maxBytes) {
          return { status: "invalid" }
        }
        const extraChunks = [target, Buffer.from(EOF_PROBE_BYTE.subarray(0, firstExtra))]
        const probeSize = Math.min(READ_OVERFLOW_CHUNK_BYTES, Math.max(1, maxBytes - totalBytes + 1))
        const overflowBuf = Buffer.allocUnsafe(probeSize)
        while (true) {
          const more = fs.readSync(fd, overflowBuf, 0, overflowBuf.length, null)
          if (more === 0) break
          totalBytes += more
          if (totalBytes > maxBytes) {
            return { status: "invalid" }
          }
          extraChunks.push(Buffer.from(overflowBuf.subarray(0, more)))
        }
        return { status: "ok", buffer: Buffer.concat(extraChunks, totalBytes) }
      }
      return { status: "ok", buffer: target }
    }

    return { status: "ok", buffer: target.subarray(0, totalBytes) }
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Probes an image file safely and computes width, height, and a 16x12 WebP data URI LQIP.
 *
 * @param {string} filePath
 * @returns {Promise<{ width: number, height: number, blurDataUrl: string | null } | null>}
 */
export const computeStaticImageMetadata = async (filePath) => {
  const read = readBoundedRegularFileBuffer(filePath, MAX_IMAGE_FILE_BYTES)
  if (read.status !== "ok") return null
  return computeStaticImageMetadataFromBuffer(read.buffer)
}
