/**
 * Asset license:
 * - lucide-icons/lucide (icons/user.svg, ISC License, Copyright (c) Lucide Contributors)
 */
/* eslint-disable @next/next/no-img-element */
import React from "react"
import { useLanguage } from "src/libs/language"

type Props = React.ImgHTMLAttributes<HTMLImageElement> & {
  fillContainer?: boolean
  priority?: boolean
}

const ProfileImage: React.FC<Props> = ({
  fillContainer = false,
  priority = false,
  loading,
  alt,
  onError,
  src,
  style,
  width,
  height,
  className,
  id,
  title,
  ...imgProps
}) => {
  const { language } = useLanguage()
  const requestedSrc = typeof src === "string" ? src : ""
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null)
  const imageRef = React.useRef<HTMLImageElement | null>(null)

  React.useEffect(() => {
    const image = imageRef.current
    if (!requestedSrc || !image?.complete || image.naturalWidth !== 0) return
    setFailedSrc(requestedSrc)
  }, [requestedSrc])

  const handleImageError: React.ReactEventHandler<HTMLImageElement> = (event) => {
    onError?.(event)
    setFailedSrc(requestedSrc)
  }

  const imageStyle: React.CSSProperties = {
    display: "block",
    objectFit: "cover",
    objectPosition: "center 38%",
    ...(fillContainer
      ? {
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
        }
      : {}),
    ...style,
  }

  if (!requestedSrc || failedSrc === requestedSrc) {
    return (
      <span
        id={id}
        className={className}
        title={title}
        role="img"
        aria-label={
          language === "en"
            ? `Failed to load ${alt || "profile"} image.`
            : `${alt || "프로필"} 이미지를 불러올 수 없습니다.`
        }
        style={{
          width,
          height,
          background: "var(--aq-surface-subtle)",
          color: "var(--aq-muted)",
          ...imageStyle,
          display: "grid",
          placeItems: "center",
        }}
      >
        <svg
          viewBox="0 0 24 24"
          width="24"
          height="24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
          style={{ width: "42%", height: "42%", maxWidth: "56px", maxHeight: "56px", opacity: 0.68 }}
        >
          <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      </span>
    )
  }

  return (
    <img
      id={id}
      className={className}
      title={title}
      alt={alt}
      src={requestedSrc}
      width={width}
      height={height}
      loading={loading || (priority ? "eager" : "lazy")}
      fetchPriority={priority ? "high" : undefined}
      decoding="async"
      draggable={false}
      onError={handleImageError}
      ref={imageRef}
      style={imageStyle}
      {...imgProps}
    />
  )
}

export default ProfileImage
