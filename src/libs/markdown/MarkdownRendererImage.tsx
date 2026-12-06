import { memo, type CSSProperties, useCallback, useEffect, useRef, useState } from "react"
import { useLanguage } from "src/libs/language"
import type { MarkdownImageFigureProps } from "src/libs/markdown/MarkdownRenderer.types"
import { normalizeSafeMarkdownImageSrc } from "src/libs/markdown/safeMarkdownUrl"
import type { PostRenderedImageMetadata } from "src/types"

export const resolvePostImageRenderedMetadata = (
  src: string,
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
): PostRenderedImageMetadata | undefined => {
  if (!imageMetadata || !src) return undefined
  if (Object.hasOwn(imageMetadata, src)) return imageMetadata[src]
  const base = src.split(/[?#]/, 1)[0] || ""
  if (base && Object.hasOwn(imageMetadata, base)) return imageMetadata[base]
  if (base) {
    try {
      const pathname = new URL(base, "https://x.invalid").pathname
      if (pathname && Object.hasOwn(imageMetadata, pathname)) {
        return imageMetadata[pathname]
      }
    } catch {
      return undefined
    }
  }
  return undefined
}

const isSafePngDataUrl = (url: string | undefined): url is string =>
  typeof url === "string" && url.startsWith("data:image/png;base64,")

export const MarkdownImageFigure = memo(
  ({
    alt,
    src,
    widthPx,
    heightPx,
    aspectRatio,
    align,
    imageMeta,
    eager = false,
    editable = false,
    imageIndex,
    onWidthCommit,
  }: MarkdownImageFigureProps) => {
    const { t } = useLanguage()
    const frameRef = useRef<HTMLElement>(null)
    const imageRef = useRef<HTMLImageElement | null>(null)
    const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null)
    const liveWidthRef = useRef<number | null>(null)
    const pointerCleanupRef = useRef<(() => void) | null>(null)
    const [draftWidthPx, setDraftWidthPx] = useState<number | null>(null)
    const [isImageLoaded, setIsImageLoaded] = useState(false)

    useEffect(() => {
      setDraftWidthPx(null)
      liveWidthRef.current = null
    }, [src, widthPx])

    useEffect(() => {
      setIsImageLoaded(Boolean(imageRef.current?.complete))
    }, [src])

    const handleImageRef = useCallback((node: HTMLImageElement | null) => {
      imageRef.current = node
      if (node && node.complete) {
        setIsImageLoaded(true)
      }
    }, [])

    useEffect(
      () => () => {
        pointerCleanupRef.current?.()
        pointerCleanupRef.current = null
      },
      []
    )

    const effectiveWidthPx = draftWidthPx ?? widthPx
    const intrinsicWidth = effectiveWidthPx ?? (imageMeta && imageMeta.width > 0 ? imageMeta.width : undefined)
    const intrinsicHeight =
      heightPx ??
      (effectiveWidthPx && imageMeta && imageMeta.width > 0 && imageMeta.height > 0
        ? Math.max(1, Math.round((effectiveWidthPx * imageMeta.height) / imageMeta.width))
        : imageMeta && imageMeta.height > 0
          ? imageMeta.height
          : undefined)
    const effectiveAspectRatio =
      aspectRatio ||
      (widthPx && heightPx ? `${widthPx} / ${heightPx}` : undefined) ||
      (intrinsicWidth && intrinsicHeight ? `${intrinsicWidth} / ${intrinsicHeight}` : undefined)
    const safeSrc = normalizeSafeMarkdownImageSrc(src)
    const safeBlurUrl = !isImageLoaded && isSafePngDataUrl(imageMeta?.blurDataUrl) ? imageMeta.blurDataUrl : undefined

    useEffect(() => {
      const image = frameRef.current?.querySelector<HTMLImageElement>("img")
      if (!image || editable || image.closest("a, button")) return
      image.tabIndex = 0
    }, [editable, safeSrc])

    const frameStyle: CSSProperties | undefined =
      effectiveWidthPx
        ? ({ "--aq-image-width": `${effectiveWidthPx}px` } as CSSProperties)
        : undefined
    const imageStyle: CSSProperties | undefined =
      effectiveAspectRatio || safeBlurUrl
        ? {
            ...(effectiveAspectRatio ? { aspectRatio: effectiveAspectRatio } : {}),
            ...(safeBlurUrl
              ? {
                  backgroundImage: `url("${safeBlurUrl}")`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                  backgroundRepeat: "no-repeat",
                }
              : {}),
          }
        : undefined

    if (!safeSrc) {
      const blockedLabel = alt || t("markdownBlockedImage")
      return <span className="aq-image-blocked" role="img" aria-label={blockedLabel}>{blockedLabel}</span>
    }

    return (
      <figure
        ref={frameRef}
        className="aq-image-frame"
        data-width-mode={effectiveWidthPx ? "custom" : "default"}
        data-align={align || undefined}
        data-editable={editable ? "true" : "false"}
        data-has-lqip={safeBlurUrl ? "true" : undefined}
        style={frameStyle}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={handleImageRef}
          src={safeSrc}
          alt={alt || ""}
          width={intrinsicWidth || undefined}
          height={intrinsicHeight || undefined}
          style={imageStyle}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : undefined}
          decoding="async"
          draggable={false}
          onLoad={() => setIsImageLoaded(true)}
          onError={() => setIsImageLoaded(true)}
        />
        {editable ? (
          <button
            type="button"
            className="aq-image-resize-handle"
            aria-label={t("markdownResizeImageAria")}
            onPointerDown={(event) => {
              if (!frameRef.current) return
              pointerCleanupRef.current?.()
              const containerWidth = frameRef.current.parentElement?.clientWidth ?? frameRef.current.clientWidth
              const currentWidth =
                draftWidthPx ??
                widthPx ??
                Math.min(frameRef.current.getBoundingClientRect().width, containerWidth || 960)

              dragStateRef.current = {
                startX: event.clientX,
                startWidth: currentWidth,
              }

              const handlePointerMove = (moveEvent: PointerEvent) => {
                const activeDrag = dragStateRef.current
                if (!activeDrag) return
                const nextWidth = Math.min(
                  Math.max(activeDrag.startWidth + (moveEvent.clientX - activeDrag.startX), 180),
                  Math.max(240, containerWidth || activeDrag.startWidth)
                )
                liveWidthRef.current = Math.round(nextWidth)
                setDraftWidthPx(Math.round(nextWidth))
              }

              const detachPointerListeners = () => {
                window.removeEventListener("pointermove", handlePointerMove)
                window.removeEventListener("pointerup", handlePointerUp)
                window.removeEventListener("pointercancel", handlePointerCancel)
                pointerCleanupRef.current = null
              }

              const handlePointerUp = () => {
                detachPointerListeners()
                const nextWidth = liveWidthRef.current ?? widthPx ?? currentWidth
                dragStateRef.current = null
                liveWidthRef.current = null
                setDraftWidthPx(null)
                onWidthCommit?.({ src: safeSrc, alt, index: imageIndex, widthPx: nextWidth })
              }

              const handlePointerCancel = () => {
                detachPointerListeners()
                dragStateRef.current = null
                liveWidthRef.current = null
                setDraftWidthPx(null)
              }

              pointerCleanupRef.current = detachPointerListeners
              window.addEventListener("pointermove", handlePointerMove)
              window.addEventListener("pointerup", handlePointerUp, { once: true })
              window.addEventListener("pointercancel", handlePointerCancel, { once: true })
            }}
          >
            <span />
          </button>
        ) : null}
        {alt ? <figcaption>{alt}</figcaption> : null}
      </figure>
    )
  }
)

MarkdownImageFigure.displayName = "MarkdownImageFigure"
