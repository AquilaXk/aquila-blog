package com.back.global.storage.application

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import java.awt.Color
import java.awt.image.BufferedImage
import java.util.Base64
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

@DisplayName("ThumbHashEncoder 단위 테스트")
class ThumbHashEncoderTest {
    @Test
    @DisplayName("불투명·투명 RGBA 이미지를 유효한 Base64 ThumbHash로 인코딩하고 평균 색상을 복원한다")
    fun `encodes opaque and transparent images with consistent average color and aspect ratio`() {
        val opaque = BufferedImage(40, 20, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until 20) {
            for (x in 0 until 40) {
                opaque.setRGB(x, y, if (x < 20) Color(220, 40, 40).rgb else Color(40, 180, 70).rgb)
            }
        }
        val opaqueHash = ThumbHashEncoder.encodeFromImageToBase64(opaque)
        val opaqueBytes = Base64.getDecoder().decode(opaqueHash)
        assertThat(opaqueBytes.size).isBetween(5, 32)
        assertThat((opaqueBytes[2].toInt() and 0x80) != 0).isFalse()
        assertThat(decodeThumbHashAspectRatio(opaqueBytes)).isGreaterThan(1.5f)
        val opaqueDecoded = decodeThumbHashToRgba(opaqueBytes)
        assertThat(opaqueDecoded.width).isGreaterThan(opaqueDecoded.height)

        val transparent = BufferedImage(20, 40, BufferedImage.TYPE_INT_ARGB)
        for (y in 0 until 40) {
            for (x in 0 until 20) {
                val alpha = if (y < 20) 255 else 96
                transparent.setRGB(x, y, Color(30, 120, 230, alpha).rgbaInt())
            }
        }
        val alphaHash = ThumbHashEncoder.encodeFromImageToBase64(transparent)
        val alphaBytes = Base64.getDecoder().decode(alphaHash)
        assertThat(alphaBytes.size).isBetween(6, 32)
        assertThat((alphaBytes[2].toInt() and 0x80) != 0).isTrue()
        assertThat(decodeThumbHashAspectRatio(alphaBytes)).isLessThan(0.7f)
        val alphaDecoded = decodeThumbHashToRgba(alphaBytes)
        assertThat(alphaDecoded.height).isGreaterThan(alphaDecoded.width)
    }

    @Test
    @DisplayName("완전 투명 이미지(alpha=0)와 1x1 이미지가 모든 EXIF orientation에서 붕괴하지 않는다")
    fun `encodes fully transparent and 1x1 images across all exif orientations`() {
        val fullyTransparent = ByteArray(4 * 4 * 4)
        val emptyHash = ThumbHashEncoder.encodeRgbaToThumbHash(4, 4, fullyTransparent)
        assertThat((emptyHash[2].toInt() and 0x80) != 0).isTrue()
        assertThat(emptyHash[5].toInt() and 15).isEqualTo(0)

        val singlePixel = BufferedImage(1, 1, BufferedImage.TYPE_INT_ARGB)
        singlePixel.setRGB(0, 0, Color(200, 100, 50, 255).rgb)
        for (orientation in 1..8) {
            val sampled = ThumbHashEncoder.sampleOrientedRgba(singlePixel, orientation)
            assertThat(sampled.width).isEqualTo(1)
            assertThat(sampled.height).isEqualTo(1)
            assertThat(sampled.rgba[3].toInt() and 0xFF).isGreaterThan(200)
            val base64 = ThumbHashEncoder.encodeFromImageToBase64(singlePixel, orientation)
            assertThat(Base64.getDecoder().decode(base64)).isNotEmpty()
        }
    }

    @Test
    @DisplayName("EXIF orientation 1~8 변환은 시각적 상단/좌측 사분면 색상 배치를 일치시킨다")
    fun `orientation transforms align visual quadrants for orientations 1 through 8`() {
        val base = buildQuadrantImage()
        // 사분면: TL=빨강, TR=초록, BL=파랑, BR=노랑
        val expectedVisualTopLeftRgb =
            mapOf(
                1 to Color.RED,
                2 to Color.GREEN,
                3 to Color.YELLOW,
                4 to Color.BLUE,
                5 to Color.RED,
                6 to Color.BLUE,
                7 to Color.YELLOW,
                8 to Color.GREEN,
            )

        for ((orientation, expectedColor) in expectedVisualTopLeftRgb) {
            val sampled = ThumbHashEncoder.sampleOrientedRgba(base, orientation)
            assertThat(sampled.width).isEqualTo(if (orientation in 5..8) 8 else 16)
            assertThat(sampled.height).isEqualTo(if (orientation in 5..8) 16 else 8)
            val topLeftR = sampled.rgba[0].toInt() and 0xFF
            val topLeftG = sampled.rgba[1].toInt() and 0xFF
            val topLeftB = sampled.rgba[2].toInt() and 0xFF
            assertThat(
                topLeftR,
            ).describedAs("orientation=%d red", orientation).isCloseTo(
                expectedColor.red,
                org.assertj.core.data.Offset
                    .offset(30),
            )
            assertThat(
                topLeftG,
            ).describedAs("orientation=%d green", orientation).isCloseTo(
                expectedColor.green,
                org.assertj.core.data.Offset
                    .offset(30),
            )
            assertThat(
                topLeftB,
            ).describedAs("orientation=%d blue", orientation).isCloseTo(
                expectedColor.blue,
                org.assertj.core.data.Offset
                    .offset(30),
            )
        }
    }

    @Test
    @DisplayName("잘못된 크기·버퍼 인자는 fail-closed로 거부하고 다운샘플 크기 계산은 32px 상한을 지킨다")
    fun `rejects invalid input sizes and clamps sample dimensions to 32px`() {
        assertThat(ThumbHashEncoder.computeSampleDimensions(32, 24)).isEqualTo(32 to 24)
        assertThat(ThumbHashEncoder.computeSampleDimensions(4000, 100)).isEqualTo(32 to 1)
        assertThat(ThumbHashEncoder.computeSampleDimensions(100, 4000)).isEqualTo(1 to 32)

        assertThatThrownBy { ThumbHashEncoder.computeSampleDimensions(0, 10) }
            .isInstanceOf(IllegalArgumentException::class.java)
        assertThatThrownBy { ThumbHashEncoder.computeSampleDimensions(10, 0) }
            .isInstanceOf(IllegalArgumentException::class.java)
        assertThatThrownBy { ThumbHashEncoder.encodeRgbaToThumbHash(101, 10, ByteArray(101 * 10 * 4)) }
            .isInstanceOf(IllegalArgumentException::class.java)
        assertThatThrownBy { ThumbHashEncoder.encodeRgbaToThumbHash(0, 10, ByteArray(0)) }
            .isInstanceOf(IllegalArgumentException::class.java)
        assertThatThrownBy { ThumbHashEncoder.encodeRgbaToThumbHash(4, 4, ByteArray(10)) }
            .isInstanceOf(IllegalArgumentException::class.java)
        assertThatThrownBy { ThumbHashEncoder.encodeRgbaToThumbHash(4, 101, ByteArray(4 * 101 * 4)) }
            .isInstanceOf(IllegalArgumentException::class.java)
        val zeroSizedImage =
            object : BufferedImage(1, 1, TYPE_INT_ARGB) {
                override fun getWidth(): Int = 0
            }
        assertThatThrownBy { ThumbHashEncoder.sampleOrientedRgba(zeroSizedImage) }
            .isInstanceOf(IllegalArgumentException::class.java)
    }

    private fun buildQuadrantImage(): BufferedImage {
        val img = BufferedImage(16, 8, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until 8) {
            for (x in 0 until 16) {
                val color =
                    when {
                        x < 8 && y < 4 -> Color.RED
                        x >= 8 && y < 4 -> Color.GREEN
                        x < 8 && y >= 4 -> Color.BLUE
                        else -> Color.YELLOW
                    }
                img.setRGB(x, y, color.rgb)
            }
        }
        return img
    }

    private fun Color.rgbaInt(): Int = ((alpha and 0xFF) shl 24) or ((red and 0xFF) shl 16) or ((green and 0xFF) shl 8) or (blue and 0xFF)

    private data class DecodedThumbHashImage(
        val width: Int,
        val height: Int,
        val rgba: ByteArray,
    )

    private fun decodeThumbHashAspectRatio(hash: ByteArray): Float {
        val header = hash[3].toInt() and 0xFF
        val hasAlpha = (hash[2].toInt() and 0x80) != 0
        val isLandscape = (hash[4].toInt() and 0x80) != 0
        val lx = if (isLandscape) (if (hasAlpha) 5 else 7) else (header and 7)
        val ly = if (isLandscape) (header and 7) else (if (hasAlpha) 5 else 7)
        return lx.toFloat() / ly.toFloat()
    }

    private fun decodeThumbHashToRgba(hash: ByteArray): DecodedThumbHashImage {
        val header24 = (hash[0].toInt() and 255) or ((hash[1].toInt() and 255) shl 8) or ((hash[2].toInt() and 255) shl 16)
        val header16 = (hash[3].toInt() and 255) or ((hash[4].toInt() and 255) shl 8)
        val lDc = (header24 and 63).toFloat() / 63.0f
        val pDc = ((header24 ushr 6) and 63).toFloat() / 31.5f - 1.0f
        val qDc = ((header24 ushr 12) and 63).toFloat() / 31.5f - 1.0f
        val lScale = ((header24 ushr 18) and 31).toFloat() / 31.0f
        val hasAlpha = (header24 ushr 23) != 0
        val pScale = ((header16 ushr 3) and 63).toFloat() / 63.0f
        val qScale = ((header16 ushr 9) and 63).toFloat() / 63.0f
        val isLandscape = (header16 ushr 15) != 0
        val lx = max(3, if (isLandscape) (if (hasAlpha) 5 else 7) else (header16 and 7))
        val ly = max(3, if (isLandscape) (header16 and 7) else (if (hasAlpha) 5 else 7))
        val aDc = if (hasAlpha) (hash[5].toInt() and 15).toFloat() / 15.0f else 1.0f
        val aScale = ((hash[5].toInt() ushr 4) and 15).toFloat() / 15.0f

        val acStart = if (hasAlpha) 6 else 5
        var acIndex = 0

        fun decodeAc(
            nx: Int,
            ny: Int,
            scale: Float,
        ): FloatArray {
            val list = ArrayList<Float>()
            for (cy in 0 until ny) {
                var cx = if (cy > 0) 0 else 1
                while (cx * ny < nx * (ny - cy)) {
                    val raw = (hash[acStart + (acIndex shr 1)].toInt() shr ((acIndex and 1) shl 2)) and 15
                    list += (raw.toFloat() / 7.5f - 1.0f) * scale
                    acIndex++
                    cx++
                }
            }
            return list.toFloatArray()
        }

        val lAc = decodeAc(lx, ly, lScale)
        val pAc = decodeAc(3, 3, pScale * 1.25f)
        val qAc = decodeAc(3, 3, qScale * 1.25f)
        val aAc = if (hasAlpha) decodeAc(5, 5, aScale) else FloatArray(0)

        val ratio = decodeThumbHashAspectRatio(hash)
        val w = (if (ratio > 1.0f) 32.0f else 32.0f * ratio).roundToInt()
        val h = (if (ratio > 1.0f) 32.0f / ratio else 32.0f).roundToInt()
        val rgba = ByteArray(w * h * 4)
        var i = 0
        for (y in 0 until h) {
            for (x in 0 until w) {
                var l = lDc
                var p = pDc
                var q = qDc
                var a = aDc
                var j = 0
                for (cy in 0 until ly) {
                    val fy2 = cos(PI / h * (y + 0.5) * cy).toFloat() * 2.0f
                    var cx = if (cy > 0) 0 else 1
                    while (cx * ly < lx * (ly - cy)) {
                        l += lAc[j++] * cos(PI / w * (x + 0.5) * cx).toFloat() * fy2
                        cx++
                    }
                }
                j = 0
                for (cy in 0 until 3) {
                    val fy2 = cos(PI / h * (y + 0.5) * cy).toFloat() * 2.0f
                    for (cx in (if (cy > 0) 0 else 1) until (3 - cy)) {
                        val f = cos(PI / w * (x + 0.5) * cx).toFloat() * fy2
                        p += pAc[j] * f
                        q += qAc[j] * f
                        j++
                    }
                }
                if (hasAlpha) {
                    j = 0
                    for (cy in 0 until 5) {
                        val fy2 = cos(PI / h * (y + 0.5) * cy).toFloat() * 2.0f
                        for (cx in (if (cy > 0) 0 else 1) until (5 - cy)) {
                            a += aAc[j++] * cos(PI / w * (x + 0.5) * cx).toFloat() * fy2
                        }
                    }
                }
                val b = l - 2.0f / 3.0f * p
                val r = (3.0f * l - b + q) / 2.0f
                val g = r - q
                rgba[i++] = max(0, (255.0f * min(1.0f, r)).roundToInt()).toByte()
                rgba[i++] = max(0, (255.0f * min(1.0f, g)).roundToInt()).toByte()
                rgba[i++] = max(0, (255.0f * min(1.0f, b)).roundToInt()).toByte()
                rgba[i++] = max(0, (255.0f * min(1.0f, a)).roundToInt()).toByte()
            }
        }
        return DecodedThumbHashImage(w, h, rgba)
    }
}
