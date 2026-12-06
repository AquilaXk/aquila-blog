/**
 * Ported from evanw/thumbhash (https://github.com/evanw/thumbhash)
 * Copyright (c) 2023 Evan Wallace
 * Licensed under the MIT License. See THIRD_PARTY_NOTICES.md ("ThumbHash").
 *
 * Server-only ThumbHash decoder (`thumbHashToRGBA` + `rgbaToDataURL`).
 */

// 근거·제약 고정 값: Base64 인코딩된 ThumbHash 바이너리 길이 상한(표준 5~32바이트 대비 여유 상한)이다.
const MAX_THUMBHASH_BASE64_CHARS = 128
const MAX_THUMBHASH_BYTES = 64
const MIN_THUMBHASH_BYTES = 5

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

const crc32 = (bytes: Uint8Array, start: number, end: number): number => {
  let c = 0xffffffff
  for (let i = start; i < end; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

const writeUint32Be = (out: Uint8Array, offset: number, value: number) => {
  out[offset] = (value >>> 24) & 0xff
  out[offset + 1] = (value >>> 16) & 0xff
  out[offset + 2] = (value >>> 8) & 0xff
  out[offset + 3] = value & 0xff
}

const writePngChunk = (out: Uint8Array, offset: number, type: string, dataLength: number): number => {
  writeUint32Be(out, offset, dataLength)
  out[offset + 4] = type.charCodeAt(0)
  out[offset + 5] = type.charCodeAt(1)
  out[offset + 6] = type.charCodeAt(2)
  out[offset + 7] = type.charCodeAt(3)
  const crc = crc32(out, offset + 4, offset + 8 + dataLength)
  writeUint32Be(out, offset + 8 + dataLength, crc)
  return offset + 12 + dataLength
}

const countAcNibbles = (nx: number, ny: number): number => {
  let count = 0
  for (let cy = 0; cy < ny; cy += 1) {
    for (let cx = cy > 0 ? 0 : 1; cx * ny < nx * (ny - cy); cx += 1) {
      count += 1
    }
  }
  return count
}

const decodeAcValues = (
  hash: Uint8Array,
  acStart: number,
  state: { acIndex: number },
  nx: number,
  ny: number,
  scale: number
): Float32Array => {
  const count = countAcNibbles(nx, ny)
  const out = new Float32Array(count)
  let writeIdx = 0
  for (let cy = 0; cy < ny; cy += 1) {
    for (let cx = cy > 0 ? 0 : 1; cx * ny < nx * (ny - cy); cx += 1) {
      const idx = state.acIndex
      state.acIndex += 1
      const nibble = (hash[acStart + (idx >> 1)]! >> ((idx & 1) << 2)) & 15
      out[writeIdx++] = (nibble / 7.5 - 1) * scale
    }
  }
  return out
}

export const thumbHashToRgba = (
  hash: Uint8Array
): { width: number; height: number; rgba: Uint8Array } | null => {
  if (typeof window !== "undefined") {
    throw new Error("src/libs/server/thumbHash.ts must only run on the server")
  }
  if (hash.length < MIN_THUMBHASH_BYTES || hash.length > MAX_THUMBHASH_BYTES) {
    return null
  }

  const header24 = hash[0]! | (hash[1]! << 8) | (hash[2]! << 16)
  const header16 = hash[3]! | (hash[4]! << 8)
  const lDc = (header24 & 63) / 63
  const pDc = ((header24 >> 6) & 63) / 31.5 - 1
  const qDc = ((header24 >> 12) & 63) / 31.5 - 1
  const lScale = ((header24 >> 18) & 31) / 31
  const hasAlpha = (header24 >> 23) !== 0
  if (hasAlpha && hash.length < 6) return null

  const pScale = ((header16 >> 3) & 63) / 63
  const qScale = ((header16 >> 9) & 63) / 63
  const isLandscape = (header16 >> 15) !== 0
  const lMax = hasAlpha ? 5 : 7
  const rawVariableDim = header16 & 7
  if (rawVariableDim < 1 || rawVariableDim > lMax) return null

  const rawLx = isLandscape ? lMax : rawVariableDim
  const rawLy = isLandscape ? rawVariableDim : lMax
  const lx = Math.max(3, rawLx)
  const ly = Math.max(3, rawLy)
  const aDc = hasAlpha ? (hash[5]! & 15) / 15 : 1
  const aScale = hasAlpha ? ((hash[5]! >> 4) & 15) / 15 : 0

  const acStart = hasAlpha ? 6 : 5
  const totalAcCount =
    countAcNibbles(lx, ly) +
    countAcNibbles(3, 3) +
    countAcNibbles(3, 3) +
    (hasAlpha ? countAcNibbles(5, 5) : 0)
  const requiredLength = acStart + ((totalAcCount + 1) >> 1)
  if (hash.length < requiredLength) return null

  const acState = { acIndex: 0 }
  const lAc = decodeAcValues(hash, acStart, acState, lx, ly, lScale)
  const pAc = decodeAcValues(hash, acStart, acState, 3, 3, pScale * 1.25)
  const qAc = decodeAcValues(hash, acStart, acState, 3, 3, qScale * 1.25)
  const aAc = hasAlpha ? decodeAcValues(hash, acStart, acState, 5, 5, aScale) : new Float32Array(0)

  const ratio = rawLx / rawLy
  const width = Math.max(1, Math.min(32, Math.round(ratio > 1 ? 32 : 32 * ratio)))
  const height = Math.max(1, Math.min(32, Math.round(ratio > 1 ? 32 / ratio : 32)))
  const rgba = new Uint8Array(width * height * 4)

  const fx = new Float32Array(lx)
  const fy = new Float32Array(ly)

  let offset = 0
  for (let y = 0; y < height; y += 1) {
    for (let cy = 0; cy < ly; cy += 1) {
      fy[cy] = Math.cos((Math.PI / height) * (y + 0.5) * cy) * 2
    }
    for (let x = 0; x < width; x += 1) {
      for (let cx = 0; cx < lx; cx += 1) {
        fx[cx] = Math.cos((Math.PI / width) * (x + 0.5) * cx)
      }

      let l = lDc
      let p = pDc
      let q = qDc
      let a = aDc

      let j = 0
      for (let cy = 0; cy < ly; cy += 1) {
        const fy2 = fy[cy]!
        for (let cx = cy > 0 ? 0 : 1; cx * ly < lx * (ly - cy); cx += 1) {
          l += lAc[j++]! * fx[cx]! * fy2
        }
      }

      j = 0
      for (let cy = 0; cy < 3; cy += 1) {
        const fy2 = fy[cy]!
        for (let cx = cy > 0 ? 0 : 1; cx < 3 - cy; cx += 1) {
          const factor = fx[cx]! * fy2
          p += pAc[j]! * factor
          q += qAc[j]! * factor
          j += 1
        }
      }

      if (hasAlpha) {
        j = 0
        for (let cy = 0; cy < 5; cy += 1) {
          const fy2 =
            cy < ly
              ? fy[cy]!
              : Math.cos((Math.PI / height) * (y + 0.5) * cy) * 2
          for (let cx = cy > 0 ? 0 : 1; cx < 5 - cy; cx += 1) {
            const fxC =
              cx < lx ? fx[cx]! : Math.cos((Math.PI / width) * (x + 0.5) * cx)
            a += aAc[j++]! * fxC * fy2
          }
        }
      }

      const b = l - (2 / 3) * p
      const r = (3 * l - b + q) / 2
      const g = r - q
      rgba[offset++] = Math.max(0, Math.round(255 * Math.min(1, r)))
      rgba[offset++] = Math.max(0, Math.round(255 * Math.min(1, g)))
      rgba[offset++] = Math.max(0, Math.round(255 * Math.min(1, b)))
      rgba[offset++] = Math.max(0, Math.round(255 * Math.min(1, a)))
    }
  }

  return { width, height, rgba }
}

export const rgbaToPngDataUrl = (width: number, height: number, rgba: Uint8Array): string => {
  const rowStride = width * 4 + 1
  const rawScanlineSize = rowStride * height
  // Stored zlib deflate block: 2B zlib header + 5B stored block header + scanlines + 4B adler32
  const idatSize = 2 + 5 + rawScanlineSize + 4
  // PNG signature (8) + IHDR (12 + 13) + IDAT (12 + idatSize) + IEND (12)
  const totalBytes = 8 + 25 + (12 + idatSize) + 12
  const png = new Uint8Array(totalBytes)

  // PNG magic signature
  png[0] = 0x89
  png[1] = 0x50
  png[2] = 0x4e
  png[3] = 0x47
  png[4] = 0x0d
  png[5] = 0x0a
  png[6] = 0x1a
  png[7] = 0x0a

  // IHDR chunk
  const ihdrDataStart = 16
  writeUint32Be(png, ihdrDataStart, width)
  writeUint32Be(png, ihdrDataStart + 4, height)
  png[ihdrDataStart + 8] = 8 // bit depth
  png[ihdrDataStart + 9] = 6 // color type RGBA
  png[ihdrDataStart + 10] = 0
  png[ihdrDataStart + 11] = 0
  png[ihdrDataStart + 12] = 0
  const idatChunkOffset = writePngChunk(png, 8, "IHDR", 13)

  // IDAT chunk payload
  let p = idatChunkOffset + 8
  png[p++] = 0x78
  png[p++] = 0x01
  png[p++] = 0x01
  png[p++] = rawScanlineSize & 0xff
  png[p++] = (rawScanlineSize >>> 8) & 0xff
  const nlen = (~rawScanlineSize) & 0xffff
  png[p++] = nlen & 0xff
  png[p++] = (nlen >>> 8) & 0xff

  let s1 = 1
  let s2 = 0
  let srcOffset = 0
  for (let y = 0; y < height; y += 1) {
    png[p++] = 0 // filter none
    s1 = (s1 + 0) % 65521
    s2 = (s2 + s1) % 65521
    for (let x = 0; x < width * 4; x += 1) {
      const byteVal = rgba[srcOffset++]!
      png[p++] = byteVal
      s1 = (s1 + byteVal) % 65521
      s2 = (s2 + s1) % 65521
    }
  }
  const adler32 = ((s2 << 16) | s1) >>> 0
  writeUint32Be(png, p, adler32)
  const iendOffset = writePngChunk(png, idatChunkOffset, "IDAT", idatSize)
  writePngChunk(png, iendOffset, "IEND", 0)

  return `data:image/png;base64,${Buffer.from(png).toString("base64")}`
}

const VALID_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/

export const decodeThumbHashBase64ToDataUrl = (
  rawBase64: string | null | undefined
): string | null => {
  if (typeof window !== "undefined") {
    throw new Error("src/libs/server/thumbHash.ts must only run on the server")
  }
  if (typeof rawBase64 !== "string") return null
  const trimmed = rawBase64.trim()
  if (
    !trimmed ||
    trimmed.length > MAX_THUMBHASH_BASE64_CHARS ||
    !VALID_BASE64_PATTERN.test(trimmed)
  ) {
    return null
  }
  const decoded = Buffer.from(trimmed, "base64")
  if (decoded.length < MIN_THUMBHASH_BYTES || decoded.length > MAX_THUMBHASH_BYTES) {
    return null
  }
  const image = thumbHashToRgba(new Uint8Array(decoded))
  if (!image) return null
  return rgbaToPngDataUrl(image.width, image.height, image.rgba)
}
