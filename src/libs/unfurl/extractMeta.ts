import { formatFileSize } from "src/libs/utils"

const EMBED_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{6,32}$/
const EMBED_SEGMENT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

const hostMatches = (hostname: string, suffix: string) =>
  hostname === suffix || hostname.endsWith(`.${suffix}`)

const humanizeHost = (hostname: string) =>
  hostname
    .replace(/^www\./i, "")
    .split(".")
    .filter(Boolean)
    .map((token) => token.charAt(0).toUpperCase() + token.slice(1))
    .join(".")

const isYouTubeHost = (host: string) =>
  host === "youtube.com" ||
  host === "m.youtube.com" ||
  host === "music.youtube.com" ||
  host === "youtube-nocookie.com" ||
  host === "youtu.be"

export const inferLinkProvider = (url: string) => {
  try {
    const parsedUrl = new URL(url)
    const host = parsedUrl.hostname.replace(/^www\./i, "").toLowerCase()

    if (isYouTubeHost(host)) return "YouTube"
    if (host === "vimeo.com") return "Vimeo"
    if (hostMatches(host, "loom.com")) return "Loom"
    if (hostMatches(host, "figma.com")) return "Figma"
    if (hostMatches(host, "codepen.io")) return "CodePen"
    if (hostMatches(host, "codesandbox.io")) return "CodeSandbox"
    if (hostMatches(host, "github.com")) return "GitHub"

    return humanizeHost(parsedUrl.hostname)
  } catch {
    return ""
  }
}

const isValidEmbedVideoId = (id: string) => EMBED_VIDEO_ID_PATTERN.test(id)

export const resolveEmbedPreviewUrl = (url: string) => {
  try {
    const parsedUrl = new URL(url)
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") return ""
    const host = parsedUrl.hostname.replace(/^www\./i, "").toLowerCase()

    if (isYouTubeHost(host)) {
      const pathMatch = parsedUrl.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]+)\/?$/)
      const shortMatch = parsedUrl.pathname.match(/^\/([A-Za-z0-9_-]+)\/?$/)
      const videoId =
        host === "youtu.be"
          ? shortMatch?.[1] || ""
          : pathMatch?.[1] || parsedUrl.searchParams.get("v") || ""
      return isValidEmbedVideoId(videoId) ? `https://www.youtube.com/embed/${videoId}` : ""
    }

    if (host === "vimeo.com" || host === "player.vimeo.com") {
      const vimeoMatch =
        host === "player.vimeo.com"
          ? parsedUrl.pathname.match(/^\/video\/([A-Za-z0-9_-]+)\/?$/)
          : parsedUrl.pathname.match(/^\/([A-Za-z0-9_-]+)\/?$/)
      const videoId = vimeoMatch?.[1] || ""
      return isValidEmbedVideoId(videoId) ? `https://player.vimeo.com/video/${videoId}` : ""
    }

    if (hostMatches(host, "loom.com")) {
      const loomMatch = parsedUrl.pathname.match(/^\/(?:share|embed)\/([A-Za-z0-9_-]+)\/?$/)
      const loomId = loomMatch?.[1] || ""
      return isValidEmbedVideoId(loomId) ? `https://www.loom.com/embed/${loomId}` : ""
    }

    if (hostMatches(host, "figma.com")) {
      if (parsedUrl.pathname === "/embed") {
        const nestedRaw = parsedUrl.searchParams.get("url") || ""
        if (!nestedRaw) return ""
        const nestedUrl = new URL(nestedRaw)
        const nestedHost = nestedUrl.hostname.replace(/^www\./i, "").toLowerCase()
        if (
          (nestedUrl.protocol !== "https:" && nestedUrl.protocol !== "http:") ||
          !hostMatches(nestedHost, "figma.com")
        ) {
          return ""
        }
        return `https://www.figma.com/embed?embed_host=aquila-blog&url=${encodeURIComponent(nestedUrl.toString())}`
      }
      return `https://www.figma.com/embed?embed_host=aquila-blog&url=${encodeURIComponent(parsedUrl.toString())}`
    }

    if (hostMatches(host, "codepen.io")) {
      const parts = parsedUrl.pathname.split("/").filter(Boolean)
      if (
        parts.length >= 3 &&
        (parts[1] === "pen" || parts[1] === "embed") &&
        EMBED_SEGMENT_PATTERN.test(parts[0]) &&
        EMBED_SEGMENT_PATTERN.test(parts[2])
      ) {
        return `https://codepen.io/${parts[0]}/embed/${parts[2]}?default-tab=result`
      }
    }

    if (hostMatches(host, "codesandbox.io")) {
      const sandboxMatch = parsedUrl.pathname.match(/^\/(?:embed\/)?s\/([A-Za-z0-9_-]{3,64})\/?$/)
      if (sandboxMatch) {
        return `https://codesandbox.io/embed/s/${sandboxMatch[1]}?view=preview`
      }
    }
  } catch {
    return ""
  }

  return ""
}

export const formatReadableFileSize = (sizeBytes?: number | null) => formatFileSize(sizeBytes)
