/* eslint-disable @next/next/no-img-element */
import React, { useCallback, useEffect, useRef, useState } from "react"
import styled from "@emotion/styled"
import {
  parseThumbnailFocusXFromUrl,
  parseThumbnailFocusYFromUrl,
  parseThumbnailZoomFromUrl,
  stripThumbnailFocusFromUrl,
} from "src/libs/thumbnailFocus"
import { normalizePublicPostImageUrl } from "src/libs/markdown/postImageUrlPolicy"
import { useLanguage } from "src/libs/language"
import type { PostRenderedImageMetadata } from "src/types"

export type PostHeaderThumbnailProps = {
  rawThumbnail: string
  alt: string
  imageMeta?: PostRenderedImageMetadata
}

const StyledThumbnailBox = styled.div`
  overflow: hidden;
  position: relative;
  margin-top: 2rem;
  border-radius: 0.375rem;
  width: 100%;
  border: 1px solid var(--aq-border);
  background-color: var(--aq-surface);
  aspect-ratio: 16 / 9;

  .thumbnailTrigger {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: zoom-in;

    &:focus-visible {
      outline: 2px solid var(--aq-focus-ring);
      outline-offset: -2px;
    }
  }
`

export const PostHeaderThumbnail: React.FC<PostHeaderThumbnailProps> = ({
  rawThumbnail,
  alt,
  imageMeta,
}) => {
  const { t } = useLanguage()
  const thumbnailSrc = rawThumbnail
    ? normalizePublicPostImageUrl(stripThumbnailFocusFromUrl(rawThumbnail))
    : ""
  const imageRef = useRef<HTMLImageElement | null>(null)
  const [isImageLoaded, setIsImageLoaded] = useState(false)

  useEffect(() => {
    setIsImageLoaded(Boolean(imageRef.current?.complete))
  }, [thumbnailSrc])

  const handleImageRef = useCallback((node: HTMLImageElement | null) => {
    imageRef.current = node
    if (node && node.complete) {
      setIsImageLoaded(true)
    }
  }, [])

  if (!thumbnailSrc) return null

  const focusX = parseThumbnailFocusXFromUrl(rawThumbnail)
  const focusY = parseThumbnailFocusYFromUrl(rawThumbnail)
  const zoom = parseThumbnailZoomFromUrl(rawThumbnail)
  const safeBlurUrl =
    !isImageLoaded &&
    typeof imageMeta?.blurDataUrl === "string" &&
    imageMeta.blurDataUrl.startsWith("data:image/png;base64,")
      ? imageMeta.blurDataUrl
      : undefined

  return (
    <StyledThumbnailBox className="thumbnail">
      <button
        type="button"
        className="thumbnailTrigger"
        aria-label={t("postThumbnailZoomAria")}
        onClick={(event) => {
          const trigger = event.currentTarget
          void import("src/libs/markdown/imageLightboxOverlay")
            .then(({ openImageLightboxOverlay }) => {
              openImageLightboxOverlay({
                src: thumbnailSrc,
                alt,
                trigger,
              })
            })
            .catch(() => {})
        }}
      >
        <img
          ref={handleImageRef}
          src={thumbnailSrc}
          alt={alt}
          width={imageMeta?.width || undefined}
          height={imageMeta?.height || undefined}
          loading="eager"
          fetchPriority="high"
          decoding="async"
          draggable={false}
          onLoad={() => setIsImageLoaded(true)}
          onError={() => setIsImageLoaded(true)}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: `${focusX}% ${focusY}%`,
            transform: `scale(${zoom})`,
            transformOrigin: `${focusX}% ${focusY}%`,
            ...(safeBlurUrl
              ? {
                  backgroundImage: `url("${safeBlurUrl}")`,
                  backgroundSize: "cover",
                  backgroundPosition: `${focusX}% ${focusY}%`,
                  backgroundRepeat: "no-repeat",
                }
              : {}),
          }}
        />
      </button>
    </StyledThumbnailBox>
  )
}

export default PostHeaderThumbnail
