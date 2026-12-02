package com.back.global.storage.application

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.nio.file.Path

@DisplayName("JpegExifOrientationParser 단위 및 악의적 입력 테스트")
class JpegExifOrientationParserTest {
    @TempDir
    lateinit var tempDir: Path

    @Test
    @DisplayName("유효한 EXIF APP1(LE/BE, XMP 혼재, 패딩, 재시작 마커)에서 orientation을 추출하고 EXIF 미보유 JPEG는 1을 반환한다")
    fun `parses valid EXIF orientation and defaults cleanly when missing EXIF`() {
        val littleEndian =
            writeJpeg(
                "le.jpg",
                byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                    app0Segment() +
                    byteArrayOf(0xFF.toByte(), 0x01, 0xFF.toByte(), 0xD0.toByte()) +
                    exifApp1Segment(littleEndian = true, orientation = 6) +
                    sosTail(),
            )
        assertThat(JpegExifOrientationParser.parseOrientation(littleEndian))
            .isEqualTo(JpegExifOrientationResult.Valid(6))

        val xmpThenBigEndian =
            writeJpeg(
                "be.jpg",
                byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xFF.toByte(), 0xE1.toByte(), 0x00, 0x0A) +
                    "http://x".encodeToByteArray() +
                    exifApp1Segment(littleEndian = false, orientation = 8, includeSubIfd = true) +
                    sosTail(),
            )
        assertThat(JpegExifOrientationParser.parseOrientation(xmpThenBigEndian))
            .isEqualTo(JpegExifOrientationResult.Valid(8))

        val noExif =
            writeJpeg(
                "noexif.jpg",
                byteArrayOf(0xFF.toByte(), 0xD8.toByte()) + app0Segment() + sosTail(),
            )
        assertThat(JpegExifOrientationParser.parseOrientation(noExif))
            .isEqualTo(JpegExifOrientationResult.Valid(1))

        val emptyIfdOffset =
            writeJpeg(
                "zero-ifd.jpg",
                byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                    wrapApp1(
                        "Exif\u0000\u0000".encodeToByteArray() +
                            byteArrayOf(0x49, 0x49, 0x2A, 0x00, 0x00, 0x00, 0x00, 0x00),
                    ),
            )
        assertThat(JpegExifOrientationParser.parseOrientation(emptyIfdOffset))
            .isEqualTo(JpegExifOrientationResult.Valid(1))

        val noTrailingNextIfd =
            writeJpeg(
                "no-next-ifd.jpg",
                byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                    wrapApp1(
                        "Exif\u0000\u0000".encodeToByteArray() +
                            byteArrayOf(
                                0x49,
                                0x49,
                                0x2A,
                                0x00,
                                0x08,
                                0x00,
                                0x00,
                                0x00,
                                0x01,
                                0x00,
                                0x12,
                                0x01,
                                0x03,
                                0x00,
                                0x01,
                                0x00,
                                0x00,
                                0x00,
                                0x05,
                                0x00,
                                0x00,
                                0x00,
                            ),
                    ),
            )
        assertThat(JpegExifOrientationParser.parseOrientation(noTrailingNextIfd))
            .isEqualTo(JpegExifOrientationResult.Valid(5))
    }

    @Test
    @DisplayName("비-APP1 잘림·EOI·비정상 마커는 안전하게 기본값 1로 종료한다")
    fun `returns default orientation safely on benign EOF or non-APP1 edge streams`() {
        val cases =
            listOf(
                byteArrayOf(0x89.toByte(), 0x50),
                byteArrayOf(0xFF.toByte(), 0xD8.toByte()),
                byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0x01),
                byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte()),
                byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xD9.toByte()),
                byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0x00),
                byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte()),
                byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 0x00, 0x01),
                byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte(), 0x00, 0x20, 0x01),
                byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE1.toByte(), 0x00, 0x03, 0x41),
            )
        cases.forEachIndexed { idx, bytes ->
            val path = writeJpeg("benign-$idx.jpg", bytes)
            assertThat(JpegExifOrientationParser.parseOrientation(path))
                .describedAs("benign case %d", idx)
                .isEqualTo(JpegExifOrientationResult.Valid(1))
        }

        val largeApp2 =
            ByteArrayOutputStream()
                .apply {
                    write(byteArrayOf(0xFF.toByte(), 0xD8.toByte()))
                    repeat(18) {
                        write(byteArrayOf(0xFF.toByte(), 0xE2.toByte(), 0xFF.toByte(), 0xFF.toByte()))
                        write(ByteArray(65533))
                    }
                }.toByteArray()
        assertThat(JpegExifOrientationParser.parseOrientation(writeJpeg("huge-app2.jpg", largeApp2)))
            .isEqualTo(JpegExifOrientationResult.Valid(1))

        val largeApp1Xmp =
            ByteArrayOutputStream()
                .apply {
                    write(byteArrayOf(0xFF.toByte(), 0xD8.toByte()))
                    repeat(18) {
                        write(byteArrayOf(0xFF.toByte(), 0xE1.toByte(), 0xFF.toByte(), 0xFF.toByte()))
                        write("http://ns.adobe.com/xap/1.0/".encodeToByteArray())
                        write(ByteArray(65533 - 28))
                    }
                }.toByteArray()
        assertThat(JpegExifOrientationParser.parseOrientation(writeJpeg("huge-app1-xmp.jpg", largeApp1Xmp)))
            .isEqualTo(JpegExifOrientationResult.Valid(1))
    }

    @Test
    @DisplayName("잘린 APP1, 순환/범위초과 IFD 오프셋, 세그먼트 폭탄, 손상된 Orientation 태그는 Malformed를 반환한다")
    fun `rejects truncated APP1, looping or huge IFD offsets, segment bombs, and bad EXIF headers`() {
        val paddingBomb =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) + ByteArray(20) { 0xFF.toByte() } + byteArrayOf(0xDA.toByte())
        val app1LenEof = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE1.toByte(), 0x00)
        val app1InvalidLen = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE1.toByte(), 0x00, 0x01)
        val app1PayloadEof = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE1.toByte(), 0x00, 0x20, 0x45, 0x78)
        val truncatedExifSig = byteArrayOf(0xFF.toByte(), 0xD8.toByte()) + wrapApp1("Exif".encodeToByteArray())
        val malformedExifSigPadding = byteArrayOf(0xFF.toByte(), 0xD8.toByte()) + wrapApp1("Exif\u0000\u0001".encodeToByteArray())
        val shortTiff = byteArrayOf(0xFF.toByte(), 0xD8.toByte()) + wrapApp1("Exif\u0000\u0000II\u002a\u0000".encodeToByteArray())
        val badByteOrder =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1("Exif\u0000\u0000XX\u002a\u0000\u0008\u0000\u0000\u0000".encodeToByteArray())
        val badMagic =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1("Exif\u0000\u0000II\u002b\u0000\u0008\u0000\u0000\u0000".encodeToByteArray())
        val overflowIfd0Offset =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() +
                        byteArrayOf(0x49, 0x49, 0x2A, 0x00, 0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte(), 0xFF.toByte()),
                )
        val tooSmallIfd0Offset =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() + byteArrayOf(0x49, 0x49, 0x2A, 0x00, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00),
                )
        val tooManyEntries =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() +
                        byteArrayOf(0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x90.toByte(), 0x00),
                )
        val entriesOutOfBounds =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() +
                        byteArrayOf(0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00),
                )
        val badOrientationType =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() +
                        byteArrayOf(
                            0x49,
                            0x49,
                            0x2A,
                            0x00,
                            0x08,
                            0x00,
                            0x00,
                            0x00,
                            0x01,
                            0x00,
                            0x12,
                            0x01,
                            0x04,
                            0x00,
                            0x01,
                            0x00,
                            0x00,
                            0x00,
                            0x01,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                        ),
                )
        val badOrientationValue =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() +
                        byteArrayOf(
                            0x49,
                            0x49,
                            0x2A,
                            0x00,
                            0x08,
                            0x00,
                            0x00,
                            0x00,
                            0x01,
                            0x00,
                            0x12,
                            0x01,
                            0x03,
                            0x00,
                            0x01,
                            0x00,
                            0x00,
                            0x00,
                            0x09,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                        ),
                )
        val selfLoopIfd =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() +
                        byteArrayOf(
                            0x49,
                            0x49,
                            0x2A,
                            0x00,
                            0x08,
                            0x00,
                            0x00,
                            0x00,
                            0x01,
                            0x00,
                            0x12,
                            0x01,
                            0x03,
                            0x00,
                            0x01,
                            0x00,
                            0x00,
                            0x00,
                            0x06,
                            0x00,
                            0x00,
                            0x00,
                            0x08,
                            0x00,
                            0x00,
                            0x00,
                        ),
                )
        val twoHopChainTooLong =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() +
                        byteArrayOf(
                            0x49,
                            0x49,
                            0x2A,
                            0x00,
                            0x08,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x0E,
                            0x00,
                            0x00,
                            0x00, // offset 8 -> 14
                            0x00,
                            0x00,
                            0x14,
                            0x00,
                            0x00,
                            0x00, // offset 14 -> 20
                            0x00,
                            0x00,
                            0x1A,
                            0x00,
                            0x00,
                            0x00, // offset 20 -> 26
                            0x00,
                            0x00,
                            0x20,
                            0x00,
                            0x00,
                            0x00, // offset 26 -> 32
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00, // offset 32 (5th hop > limit 4)
                        ),
                )
        val badSubIfdLoop =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() +
                        byteArrayOf(
                            0x49,
                            0x49,
                            0x2A,
                            0x00,
                            0x08,
                            0x00,
                            0x00,
                            0x00,
                            0x01,
                            0x00,
                            0x69,
                            0x87.toByte(),
                            0x04,
                            0x00,
                            0x01,
                            0x00,
                            0x00,
                            0x00,
                            0x08,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                        ),
                )
        val badSubIfdOutOfBounds =
            byteArrayOf(0xFF.toByte(), 0xD8.toByte()) +
                wrapApp1(
                    "Exif\u0000\u0000".encodeToByteArray() +
                        byteArrayOf(
                            0x49,
                            0x49,
                            0x2A,
                            0x00,
                            0x08,
                            0x00,
                            0x00,
                            0x00,
                            0x01,
                            0x00,
                            0x69,
                            0x87.toByte(),
                            0x04,
                            0x00,
                            0x01,
                            0x00,
                            0x00,
                            0x00,
                            0xFF.toByte(),
                            0x0F,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                            0x00,
                        ),
                )
        val segmentBomb =
            ByteArrayOutputStream()
                .apply {
                    write(byteArrayOf(0xFF.toByte(), 0xD8.toByte()))
                    repeat(66) { write(app0Segment()) }
                }.toByteArray()

        val malformedList =
            listOf(
                "paddingBomb" to paddingBomb,
                "app1LenEof" to app1LenEof,
                "app1InvalidLen" to app1InvalidLen,
                "app1PayloadEof" to app1PayloadEof,
                "truncatedExifSig" to truncatedExifSig,
                "malformedExifSigPadding" to malformedExifSigPadding,
                "shortTiff" to shortTiff,
                "badByteOrder" to badByteOrder,
                "badMagic" to badMagic,
                "overflowIfd0Offset" to overflowIfd0Offset,
                "tooSmallIfd0Offset" to tooSmallIfd0Offset,
                "tooManyEntries" to tooManyEntries,
                "entriesOutOfBounds" to entriesOutOfBounds,
                "badOrientationType" to badOrientationType,
                "badOrientationValue" to badOrientationValue,
                "selfLoopIfd" to selfLoopIfd,
                "twoHopChainTooLong" to twoHopChainTooLong,
                "badSubIfdLoop" to badSubIfdLoop,
                "badSubIfdOutOfBounds" to badSubIfdOutOfBounds,
                "segmentBomb" to segmentBomb,
            )

        malformedList.forEach { (name, bytes) ->
            assertThat(JpegExifOrientationParser.parseOrientation(writeJpeg("$name.jpg", bytes)))
                .describedAs("malformed case %s", name)
                .isEqualTo(JpegExifOrientationResult.Malformed)
        }
    }

    private fun writeJpeg(
        name: String,
        bytes: ByteArray,
    ): Path {
        val path = tempDir.resolve(name)
        Files.write(path, bytes)
        return path
    }

    private fun app0Segment(): ByteArray =
        byteArrayOf(
            0xFF.toByte(),
            0xE0.toByte(),
            0x00,
            0x08,
            0x4A,
            0x46,
            0x49,
            0x46,
            0x00,
            0x01,
        )

    private fun sosTail(): ByteArray = byteArrayOf(0xFF.toByte(), 0xDA.toByte(), 0x00, 0x02, 0xFF.toByte(), 0xD9.toByte())

    private fun wrapApp1(payload: ByteArray): ByteArray {
        val len = payload.size + 2
        return byteArrayOf(0xFF.toByte(), 0xE1.toByte(), ((len ushr 8) and 0xFF).toByte(), (len and 0xFF).toByte()) + payload
    }

    private fun exifApp1Segment(
        littleEndian: Boolean,
        orientation: Int,
        includeSubIfd: Boolean = false,
    ): ByteArray {
        val out = ByteArrayOutputStream()
        out.write("Exif\u0000\u0000".encodeToByteArray())
        if (littleEndian) {
            out.write(byteArrayOf(0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00))
            out.write(byteArrayOf(0x01, 0x00))
            out.write(byteArrayOf(0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation.toByte(), 0x00, 0x00, 0x00))
            out.write(byteArrayOf(0x00, 0x00, 0x00, 0x00))
        } else {
            out.write(byteArrayOf(0x4D, 0x4D, 0x00, 0x2A, 0x00, 0x00, 0x00, 0x08))
            val entryCount = if (includeSubIfd) 2 else 1
            out.write(byteArrayOf(0x00, entryCount.toByte()))
            out.write(byteArrayOf(0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation.toByte(), 0x00, 0x00))
            if (includeSubIfd) {
                val subIfdOffset = 8 + 2 + 24 + 4
                out.write(byteArrayOf(0x87.toByte(), 0x69, 0x00, 0x04, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, subIfdOffset.toByte()))
                out.write(byteArrayOf(0x00, 0x00, 0x00, 0x00))
                out.write(byteArrayOf(0x00, 0x00, 0x00, 0x00, 0x00, 0x00))
            } else {
                out.write(byteArrayOf(0x00, 0x00, 0x00, 0x00))
            }
        }
        return wrapApp1(out.toByteArray())
    }
}
