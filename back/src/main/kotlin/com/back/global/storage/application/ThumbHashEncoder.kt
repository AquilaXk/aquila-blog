/*
 * Ported from evanw/thumbhash (Java implementation: com.madebyevan.thumbhash.ThumbHash)
 * Copyright (c) 2023 Evan Wallace
 * Licensed under the MIT License. See THIRD_PARTY_NOTICES.md ("evanw/thumbhash").
 */
package com.back.global.storage.application

import java.awt.AlphaComposite
import java.awt.RenderingHints
import java.awt.geom.AffineTransform
import java.awt.image.BufferedImage
import java.util.Base64
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max

internal object ThumbHashEncoder {
    // 임의·조정 가능 값: 32x32 이하 다운샘플은 RGBA 버퍼를 4 KiB(< 8 KiB) 이하로 제한해 ThumbHash 인코딩 시 힙 압박을 줄인다.
    // 트레이드오프에 따라 조정할 수 있으나 evanw/thumbhash 상한(100px)을 넘기면 안 된다.
    internal const val MAX_SAMPLE_DIMENSION = 32

    // 근거·제약 고정 값: evanw/thumbhash 규격 상 RGBA 입력의 가로·세로는 100px을 넘길 수 없다.
    private const val THUMBHASH_MAX_INPUT_DIMENSION = 100

    private const val EXIF_ORIENTATION_DEFAULT = 1
    private const val EXIF_ORIENTATION_FLIP_HORIZONTAL = 2
    private const val EXIF_ORIENTATION_ROTATE_180 = 3
    private const val EXIF_ORIENTATION_FLIP_VERTICAL = 4
    private const val EXIF_ORIENTATION_TRANSPOSE = 5
    private const val EXIF_ORIENTATION_ROTATE_90_CW = 6
    private const val EXIF_ORIENTATION_TRANSVERSE = 7
    private const val EXIF_ORIENTATION_ROTATE_90_CCW = 8

    fun encodeFromImageToBase64(
        image: BufferedImage,
        exifOrientation: Int = EXIF_ORIENTATION_DEFAULT,
    ): String {
        val sampled = sampleOrientedRgba(image, exifOrientation)
        val hash = encodeRgbaToThumbHash(sampled.width, sampled.height, sampled.rgba)
        return Base64.getEncoder().encodeToString(hash)
    }

    internal fun sampleOrientedRgba(
        image: BufferedImage,
        exifOrientation: Int = EXIF_ORIENTATION_DEFAULT,
    ): SampledRgba {
        val srcW = image.width
        val srcH = image.height
        require(srcW > 0 && srcH > 0) { "Image dimensions must be positive: ${srcW}x$srcH" }

        val swapped = isOrientationDimensionSwapped(exifOrientation)
        val visualW = if (swapped) srcH else srcW
        val visualH = if (swapped) srcW else srcH
        val (targetW, targetH) = computeSampleDimensions(visualW, visualH)

        val canvas = BufferedImage(targetW, targetH, BufferedImage.TYPE_INT_ARGB)
        val g2d = canvas.createGraphics()
        try {
            g2d.composite = AlphaComposite.Src
            g2d.setRenderingHint(
                RenderingHints.KEY_INTERPOLATION,
                RenderingHints.VALUE_INTERPOLATION_BILINEAR,
            )
            val transform = buildOrientationTransform(srcW, srcH, targetW, targetH, exifOrientation)
            g2d.drawImage(image, transform, null)
        } finally {
            g2d.dispose()
        }

        val pixelCount = targetW * targetH
        val argb = IntArray(pixelCount)
        canvas.getRGB(0, 0, targetW, targetH, argb, 0, targetW)
        val rgba = ByteArray(pixelCount * 4)
        for (i in 0 until pixelCount) {
            val pixel = argb[i]
            val base = i * 4
            rgba[base] = ((pixel ushr 16) and 0xFF).toByte()
            rgba[base + 1] = ((pixel ushr 8) and 0xFF).toByte()
            rgba[base + 2] = (pixel and 0xFF).toByte()
            rgba[base + 3] = ((pixel ushr 24) and 0xFF).toByte()
        }
        return SampledRgba(targetW, targetH, rgba)
    }

    internal fun isOrientationDimensionSwapped(exifOrientation: Int): Boolean =
        exifOrientation in EXIF_ORIENTATION_TRANSPOSE..EXIF_ORIENTATION_ROTATE_90_CCW

    internal fun computeSampleDimensions(
        width: Int,
        height: Int,
    ): Pair<Int, Int> {
        require(width > 0 && height > 0) { "Sample dimensions must be positive: ${width}x$height" }
        if (width <= MAX_SAMPLE_DIMENSION && height <= MAX_SAMPLE_DIMENSION) {
            return width to height
        }
        return if (width >= height) {
            val scaledH =
                max(
                    1,
                    java.lang.Math.round(MAX_SAMPLE_DIMENSION.toFloat() * height.toFloat() / width.toFloat()),
                )
            MAX_SAMPLE_DIMENSION to scaledH
        } else {
            val scaledW =
                max(
                    1,
                    java.lang.Math.round(MAX_SAMPLE_DIMENSION.toFloat() * width.toFloat() / height.toFloat()),
                )
            scaledW to MAX_SAMPLE_DIMENSION
        }
    }

    internal fun encodeRgbaToThumbHash(
        width: Int,
        height: Int,
        rgba: ByteArray,
    ): ByteArray {
        require(width in 1..THUMBHASH_MAX_INPUT_DIMENSION && height in 1..THUMBHASH_MAX_INPUT_DIMENSION) {
            "${width}x$height exceeds ${THUMBHASH_MAX_INPUT_DIMENSION}x$THUMBHASH_MAX_INPUT_DIMENSION limit"
        }
        val pixelCount = width * height
        require(rgba.size == pixelCount * 4) {
            "Expected ${pixelCount * 4} RGBA bytes for ${width}x$height, got ${rgba.size}"
        }

        var avgR = 0.0f
        var avgG = 0.0f
        var avgB = 0.0f
        var avgA = 0.0f
        var byteIndex = 0
        for (i in 0 until pixelCount) {
            val alpha = (rgba[byteIndex + 3].toInt() and 0xFF) / 255.0f
            avgR += alpha / 255.0f * (rgba[byteIndex].toInt() and 0xFF)
            avgG += alpha / 255.0f * (rgba[byteIndex + 1].toInt() and 0xFF)
            avgB += alpha / 255.0f * (rgba[byteIndex + 2].toInt() and 0xFF)
            avgA += alpha
            byteIndex += 4
        }
        if (avgA > 0.0f) {
            avgR /= avgA
            avgG /= avgA
            avgB /= avgA
        }

        val hasAlpha = avgA < pixelCount.toFloat()
        val lLimit = if (hasAlpha) 5 else 7
        val maxSide = max(width, height).toFloat()
        val lx = max(1, java.lang.Math.round((lLimit * width).toFloat() / maxSide))
        val ly = max(1, java.lang.Math.round((lLimit * height).toFloat() / maxSide))

        val l = FloatArray(pixelCount)
        val p = FloatArray(pixelCount)
        val q = FloatArray(pixelCount)
        val a = FloatArray(pixelCount)

        byteIndex = 0
        for (i in 0 until pixelCount) {
            val alpha = (rgba[byteIndex + 3].toInt() and 0xFF) / 255.0f
            val r = avgR * (1.0f - alpha) + alpha / 255.0f * (rgba[byteIndex].toInt() and 0xFF)
            val g = avgG * (1.0f - alpha) + alpha / 255.0f * (rgba[byteIndex + 1].toInt() and 0xFF)
            val b = avgB * (1.0f - alpha) + alpha / 255.0f * (rgba[byteIndex + 2].toInt() and 0xFF)
            l[i] = (r + g + b) / 3.0f
            p[i] = (r + g) / 2.0f - b
            q[i] = r - g
            a[i] = alpha
            byteIndex += 4
        }

        val lChannel = encodeChannel(max(3, lx), max(3, ly), width, height, l)
        val pChannel = encodeChannel(3, 3, width, height, p)
        val qChannel = encodeChannel(3, 3, width, height, q)
        val aChannel = if (hasAlpha) encodeChannel(5, 5, width, height, a) else null

        val isLandscape = width > height
        val header24 =
            java.lang.Math.round(63.0f * lChannel.dc) or
                (java.lang.Math.round(31.5f + 31.5f * pChannel.dc) shl 6) or
                (java.lang.Math.round(31.5f + 31.5f * qChannel.dc) shl 12) or
                (java.lang.Math.round(31.0f * lChannel.scale) shl 18) or
                (if (hasAlpha) 1 shl 23 else 0)
        val header16 =
            (if (isLandscape) ly else lx) or
                (java.lang.Math.round(63.0f * pChannel.scale) shl 3) or
                (java.lang.Math.round(63.0f * qChannel.scale) shl 9) or
                (if (isLandscape) 1 shl 15 else 0)
        val acStart = if (hasAlpha) 6 else 5
        val acCount =
            lChannel.ac.size + pChannel.ac.size + qChannel.ac.size + (aChannel?.ac?.size ?: 0)
        val hash = ByteArray(acStart + (acCount + 1) / 2)
        hash[0] = header24.toByte()
        hash[1] = (header24 ushr 8).toByte()
        hash[2] = (header24 ushr 16).toByte()
        hash[3] = header16.toByte()
        hash[4] = (header16 ushr 8).toByte()
        if (aChannel != null) {
            hash[5] =
                (
                    java.lang.Math.round(15.0f * aChannel.dc) or
                        (java.lang.Math.round(15.0f * aChannel.scale) shl 4)
                ).toByte()
        }

        var acIndex = 0
        acIndex = writeAcNibbles(lChannel.ac, hash, acStart, acIndex)
        acIndex = writeAcNibbles(pChannel.ac, hash, acStart, acIndex)
        acIndex = writeAcNibbles(qChannel.ac, hash, acStart, acIndex)
        if (aChannel != null) {
            writeAcNibbles(aChannel.ac, hash, acStart, acIndex)
        }
        return hash
    }

    private fun buildOrientationTransform(
        srcW: Int,
        srcH: Int,
        dstW: Int,
        dstH: Int,
        exifOrientation: Int,
    ): AffineTransform {
        val dw = dstW.toDouble()
        val dh = dstH.toDouble()
        val sw = srcW.toDouble()
        val sh = srcH.toDouble()
        return when (exifOrientation) {
            EXIF_ORIENTATION_FLIP_HORIZONTAL ->
                AffineTransform(-dw / sw, 0.0, 0.0, dh / sh, dw, 0.0)
            EXIF_ORIENTATION_ROTATE_180 ->
                AffineTransform(-dw / sw, 0.0, 0.0, -dh / sh, dw, dh)
            EXIF_ORIENTATION_FLIP_VERTICAL ->
                AffineTransform(dw / sw, 0.0, 0.0, -dh / sh, 0.0, dh)
            EXIF_ORIENTATION_TRANSPOSE ->
                AffineTransform(0.0, dh / sw, dw / sh, 0.0, 0.0, 0.0)
            EXIF_ORIENTATION_ROTATE_90_CW ->
                AffineTransform(0.0, dh / sw, -dw / sh, 0.0, dw, 0.0)
            EXIF_ORIENTATION_TRANSVERSE ->
                AffineTransform(0.0, -dh / sw, -dw / sh, 0.0, dw, dh)
            EXIF_ORIENTATION_ROTATE_90_CCW ->
                AffineTransform(0.0, -dh / sw, dw / sh, 0.0, 0.0, dh)
            else ->
                AffineTransform(dw / sw, 0.0, 0.0, dh / sh, 0.0, 0.0)
        }
    }

    private fun encodeChannel(
        nx: Int,
        ny: Int,
        width: Int,
        height: Int,
        channel: FloatArray,
    ): EncodedChannel {
        val ac = FloatArray(countAcCoefficients(nx, ny))
        val fx = FloatArray(width)
        var dc = 0.0f
        var scale = 0.0f
        var n = 0
        for (cy in 0 until ny) {
            var cx = 0
            while (cx * ny < nx * (ny - cy)) {
                for (x in 0 until width) {
                    fx[x] = cos(PI / width * cx * (x + 0.5f)).toFloat()
                }
                var f = 0.0f
                for (y in 0 until height) {
                    val fy = cos(PI / height * cy * (y + 0.5f)).toFloat()
                    val rowBase = y * width
                    for (x in 0 until width) {
                        f += channel[rowBase + x] * fx[x] * fy
                    }
                }
                f /= (width * height).toFloat()
                if (cx > 0 || cy > 0) {
                    ac[n++] = f
                    scale = max(scale, abs(f))
                } else {
                    dc = f
                }
                cx++
            }
        }
        if (scale > 0.0f) {
            for (i in ac.indices) {
                ac[i] = 0.5f + 0.5f / scale * ac[i]
            }
        }
        return EncodedChannel(dc, ac, scale)
    }

    private fun countAcCoefficients(
        nx: Int,
        ny: Int,
    ): Int {
        var count = 0
        for (cy in 0 until ny) {
            var cx = if (cy > 0) 0 else 1
            while (cx * ny < nx * (ny - cy)) {
                count++
                cx++
            }
        }
        return count
    }

    private fun writeAcNibbles(
        ac: FloatArray,
        hash: ByteArray,
        start: Int,
        startIndex: Int,
    ): Int {
        var index = startIndex
        for (value in ac) {
            val pos = start + (index ushr 1)
            val shift = (index and 1) shl 2
            val quantized = java.lang.Math.round(15.0f * value)
            val current = hash[pos].toInt() and 0xFF
            hash[pos] = (current or (quantized shl shift)).toByte()
            index++
        }
        return index
    }

    internal class SampledRgba(
        val width: Int,
        val height: Int,
        val rgba: ByteArray,
    )

    private class EncodedChannel(
        val dc: Float,
        val ac: FloatArray,
        val scale: Float,
    )
}
