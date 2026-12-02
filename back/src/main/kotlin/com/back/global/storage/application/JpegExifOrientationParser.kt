package com.back.global.storage.application

import java.io.BufferedInputStream
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path

internal sealed interface JpegExifOrientationResult {
    data class Valid(
        val orientation: Int,
    ) : JpegExifOrientationResult

    data object Malformed : JpegExifOrientationResult
}

internal object JpegExifOrientationParser {
    internal const val DEFAULT_ORIENTATION = 1

    private const val JPEG_MARKER_PREFIX = 0xFF
    private const val JPEG_SOI_LOW = 0xD8
    private const val JPEG_MARKER_APP1 = 0xE1
    private const val JPEG_MARKER_SOS = 0xDA
    private const val JPEG_MARKER_EOI = 0xD9
    private const val JPEG_MARKER_TEM = 0x01
    private const val JPEG_MARKER_RST0 = 0xD0
    private const val JPEG_MARKER_RST7 = 0xD7

    private const val EXIF_TAG_ORIENTATION = 0x0112
    private const val EXIF_TAG_SUB_IFD_POINTER = 0x8769
    private const val TIFF_TYPE_SHORT = 3
    private const val TIFF_TYPE_LONG = 4
    private const val TIFF_MAGIC = 42
    private const val TIFF_BYTE_ORDER_LITTLE = 0x49
    private const val TIFF_BYTE_ORDER_BIG = 0x4D
    private const val EXIF_SIGNATURE_BYTES = 6
    private const val TIFF_HEADER_BYTES = 8
    private const val IFD_ENTRY_BYTES = 12

    // 임의·조정 가능 값: ImageIO/컨테이너 선검사 버퍼와 맞춘 8 KiB 스트림 버퍼다.
    private const val IO_BUFFER_BYTES = 8 * 1024

    // 임의·조정 가능 값: SOS 이전에 허용하는 JPEG 세그먼트 상한(64개)으로 과도한 세그먼트 스캔을 차단한다.
    private const val MAX_JPEG_SEGMENTS = 64

    // 임의·조정 가능 값: 마커 앞 연속 0xFF 채움 바이트 허용 상한(16바이트)으로 무한 패딩 입력을 막는다.
    private const val MAX_MARKER_PADDING_BYTES = 16

    // 임의·조정 가능 값: 큰 ICC/XMP 메타데이터를 건너뛰되 1 MiB를 넘는 선두 메타데이터 스캔은 중단한다.
    private const val MAX_JPEG_SCAN_BYTES = 1024 * 1024L

    // 임의·조정 가능 값: 단일 EXIF IFD 엔트리 상한(128개)으로 OOM과 CPU 남용을 방지한다.
    private const val MAX_EXIF_IFD_ENTRIES = 128

    // 임의·조정 가능 값: IFD 체인(IFD0->IFD1 등) 순회 상한(4홉)으로 조작된 오프셋 순환을 차단한다.
    private const val MAX_IFD_CHAIN_HOPS = 4

    fun parseOrientation(path: Path): JpegExifOrientationResult {
        BufferedInputStream(Files.newInputStream(path), IO_BUFFER_BYTES).use { input ->
            val b0 = input.read()
            val b1 = input.read()
            if (b0 != JPEG_MARKER_PREFIX || b1 != JPEG_SOI_LOW) {
                return JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
            }
            return scanJpegSegments(input)
        }
    }

    private fun scanJpegSegments(input: InputStream): JpegExifOrientationResult {
        var bytesScanned = 2L
        for (segmentIndex in 0 until MAX_JPEG_SEGMENTS) {
            val prefix = input.read()
            if (prefix < 0) return JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
            bytesScanned++
            if (prefix != JPEG_MARKER_PREFIX) {
                return JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
            }

            var marker = input.read()
            var paddingCount = 0
            while (marker == JPEG_MARKER_PREFIX) {
                bytesScanned++
                paddingCount++
                if (paddingCount > MAX_MARKER_PADDING_BYTES) {
                    return JpegExifOrientationResult.Malformed
                }
                marker = input.read()
            }
            if (marker < 0) return JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
            bytesScanned++

            if (marker == 0x00 || marker == JPEG_MARKER_SOS || marker == JPEG_MARKER_EOI) {
                return JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
            }
            if (marker == JPEG_MARKER_TEM || marker == JPEG_SOI_LOW || marker in JPEG_MARKER_RST0..JPEG_MARKER_RST7) {
                continue
            }

            val lenHi = input.read()
            val lenLo = input.read()
            if (lenHi < 0 || lenLo < 0) {
                return if (marker == JPEG_MARKER_APP1) {
                    JpegExifOrientationResult.Malformed
                } else {
                    JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
                }
            }
            bytesScanned += 2L
            val segmentLength = (lenHi shl 8) or lenLo
            if (segmentLength < 2) {
                return if (marker == JPEG_MARKER_APP1) {
                    JpegExifOrientationResult.Malformed
                } else {
                    JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
                }
            }

            val payloadLength = segmentLength - 2
            if (marker == JPEG_MARKER_APP1) {
                if (bytesScanned + payloadLength > MAX_JPEG_SCAN_BYTES) {
                    return JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
                }
                val payload = ByteArray(payloadLength)
                if (readExact(input, payload, payloadLength) != payloadLength) {
                    return JpegExifOrientationResult.Malformed
                }
                bytesScanned += payloadLength.toLong()
                if (hasExifSignature(payload)) {
                    return parseExifTiff(payload)
                }
                if (isMalformedExifSignature(payload)) {
                    return JpegExifOrientationResult.Malformed
                }
            } else {
                if (bytesScanned + payloadLength > MAX_JPEG_SCAN_BYTES) {
                    return JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
                }
                val skipped = skipExact(input, payloadLength.toLong())
                if (skipped != payloadLength.toLong()) {
                    return JpegExifOrientationResult.Valid(DEFAULT_ORIENTATION)
                }
                bytesScanned += skipped
            }
        }
        return JpegExifOrientationResult.Malformed
    }

    private fun parseExifTiff(payload: ByteArray): JpegExifOrientationResult {
        val tiffLen = payload.size - EXIF_SIGNATURE_BYTES
        if (tiffLen < TIFF_HEADER_BYTES) {
            return JpegExifOrientationResult.Malformed
        }

        val byteOrder =
            when {
                payload[EXIF_SIGNATURE_BYTES].toInt() and 0xFF == TIFF_BYTE_ORDER_LITTLE &&
                    payload[EXIF_SIGNATURE_BYTES + 1].toInt() and 0xFF == TIFF_BYTE_ORDER_LITTLE -> true
                payload[EXIF_SIGNATURE_BYTES].toInt() and 0xFF == TIFF_BYTE_ORDER_BIG &&
                    payload[EXIF_SIGNATURE_BYTES + 1].toInt() and 0xFF == TIFF_BYTE_ORDER_BIG -> false
                else -> return JpegExifOrientationResult.Malformed
            }

        if (readUint16(payload, EXIF_SIGNATURE_BYTES + 2, byteOrder) != TIFF_MAGIC) {
            return JpegExifOrientationResult.Malformed
        }

        var currentIfdOffset = readUint32Unsigned(payload, EXIF_SIGNATURE_BYTES + 4, byteOrder)
        var orientation = DEFAULT_ORIENTATION
        val visitedOffsets = LongArray(MAX_IFD_CHAIN_HOPS)
        var hop = 0

        while (currentIfdOffset != 0L) {
            if (hop >= MAX_IFD_CHAIN_HOPS) {
                return JpegExifOrientationResult.Malformed
            }
            for (i in 0 until hop) {
                if (visitedOffsets[i] == currentIfdOffset) {
                    return JpegExifOrientationResult.Malformed
                }
            }
            visitedOffsets[hop++] = currentIfdOffset

            if (currentIfdOffset < TIFF_HEADER_BYTES.toLong() || currentIfdOffset + 2L > tiffLen.toLong()) {
                return JpegExifOrientationResult.Malformed
            }
            val entryCountOffset = EXIF_SIGNATURE_BYTES + currentIfdOffset.toInt()
            val entryCount = readUint16(payload, entryCountOffset, byteOrder)
            if (entryCount > MAX_EXIF_IFD_ENTRIES) {
                return JpegExifOrientationResult.Malformed
            }
            val entriesEnd = currentIfdOffset + 2L + entryCount.toLong() * IFD_ENTRY_BYTES.toLong()
            if (entriesEnd > tiffLen.toLong()) {
                return JpegExifOrientationResult.Malformed
            }

            if (hop == 1) {
                for (i in 0 until entryCount) {
                    val entryOffset = entryCountOffset + 2 + i * IFD_ENTRY_BYTES
                    val tag = readUint16(payload, entryOffset, byteOrder)
                    val type = readUint16(payload, entryOffset + 2, byteOrder)
                    val count = readUint32Unsigned(payload, entryOffset + 4, byteOrder)
                    if (tag == EXIF_TAG_ORIENTATION) {
                        if (type != TIFF_TYPE_SHORT || count != 1L) {
                            return JpegExifOrientationResult.Malformed
                        }
                        val value = readUint16(payload, entryOffset + 8, byteOrder)
                        if (value !in 1..8) {
                            return JpegExifOrientationResult.Malformed
                        }
                        orientation = value
                    } else if (tag == EXIF_TAG_SUB_IFD_POINTER && type == TIFF_TYPE_LONG && count == 1L) {
                        val subIfdOffset = readUint32Unsigned(payload, entryOffset + 8, byteOrder)
                        if (
                            subIfdOffset < TIFF_HEADER_BYTES.toLong() ||
                            subIfdOffset + 2L > tiffLen.toLong() ||
                            subIfdOffset == currentIfdOffset
                        ) {
                            return JpegExifOrientationResult.Malformed
                        }
                    }
                }
            }

            currentIfdOffset =
                if (entriesEnd + 4L <= tiffLen.toLong()) {
                    readUint32Unsigned(payload, EXIF_SIGNATURE_BYTES + entriesEnd.toInt(), byteOrder)
                } else {
                    0L
                }
        }

        return JpegExifOrientationResult.Valid(orientation)
    }

    private fun hasExifSignature(payload: ByteArray): Boolean =
        payload.size >= EXIF_SIGNATURE_BYTES &&
            payload[0] == 'E'.code.toByte() &&
            payload[1] == 'x'.code.toByte() &&
            payload[2] == 'i'.code.toByte() &&
            payload[3] == 'f'.code.toByte() &&
            payload[4] == 0.toByte() &&
            payload[5] == 0.toByte()

    private fun isMalformedExifSignature(payload: ByteArray): Boolean =
        payload.size >= 4 &&
            payload[0] == 'E'.code.toByte() &&
            payload[1] == 'x'.code.toByte() &&
            payload[2] == 'i'.code.toByte() &&
            payload[3] == 'f'.code.toByte()

    private fun readUint16(
        bytes: ByteArray,
        offset: Int,
        littleEndian: Boolean,
    ): Int {
        val b0 = bytes[offset].toInt() and 0xFF
        val b1 = bytes[offset + 1].toInt() and 0xFF
        return if (littleEndian) b0 or (b1 shl 8) else (b0 shl 8) or b1
    }

    private fun readUint32Unsigned(
        bytes: ByteArray,
        offset: Int,
        littleEndian: Boolean,
    ): Long {
        val b0 = bytes[offset].toLong() and 0xFFL
        val b1 = bytes[offset + 1].toLong() and 0xFFL
        val b2 = bytes[offset + 2].toLong() and 0xFFL
        val b3 = bytes[offset + 3].toLong() and 0xFFL
        return if (littleEndian) {
            b0 or (b1 shl 8) or (b2 shl 16) or (b3 shl 24)
        } else {
            (b0 shl 24) or (b1 shl 16) or (b2 shl 8) or b3
        }
    }

    private fun readExact(
        input: InputStream,
        buffer: ByteArray,
        targetLength: Int,
    ): Int {
        var totalRead = 0
        while (totalRead < targetLength) {
            val read = input.read(buffer, totalRead, targetLength - totalRead)
            if (read <= 0) break
            totalRead += read
        }
        return totalRead
    }

    private fun skipExact(
        input: InputStream,
        targetBytes: Long,
    ): Long {
        var remaining = targetBytes
        val discardBuffer = ByteArray(IO_BUFFER_BYTES)
        while (remaining > 0L) {
            val toRead = minOf(remaining, discardBuffer.size.toLong()).toInt()
            val read = input.read(discardBuffer, 0, toRead)
            if (read <= 0) break
            remaining -= read.toLong()
        }
        return targetBytes - remaining
    }
}
