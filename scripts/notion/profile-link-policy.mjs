/**
 * URL protocol policy, icon inference, and default profile baseline shared by
 * the Notion profile parser and sync pipeline.
 */

export const DEFAULT_PROFILE_BASE = Object.freeze({
  username: "aquila",
  name: "aquila",
  nickname: "aquila",
  modifiedAt: "",
  profileImageUrl: "/avatar.png",
  profileRole: "Backend Developer",
  profileBio: "",
  aboutHeadline: "",
  aboutRole: "Backend Developer",
  aboutBio: "",
  aboutSections: [],
  aboutProjectSectionTitle: "프로젝트",
  aboutProjects: [],
  blogTitle: "AquilaLog",
  homeIntroTitle: "비밀스러운 IT 공작소",
  homeIntroDescription: "비밀스러운 지식들을 탐구하는데 목적을 두고 있습니다",
  blogDesign: "legacy",
  legacyBlogScheme: "light",
  serviceLinks: [],
  contactLinks: [],
})

const KNOWN_ICON_NAMES = new Set([
  "service", "briefcase", "laptop", "rocket", "spark", "search", "tag", "camera", "question",
  "github", "linkedin", "mail", "message", "instagram", "globe", "link", "phone", "bell",
])

const SERVICE_LINK_PROTOCOLS = new Set(["http:", "https:"])
const CONTACT_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"])
const BLOCKED_LINK_PROTOCOL_RE = /^(javascript|data|vbscript|file|blob):/i
export const BARE_URL_TEXT_RE = /^(?:https?:\/\/|mailto:|tel:|javascript:|data:|vbscript:|file:|blob:)/i
const EXPLICIT_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i
const EMAIL_LIKE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_LIKE_RE = /^\+?[0-9][0-9\s\-()]{6,}$/

export const isBlockedLinkProtocol = (raw) => BLOCKED_LINK_PROTOCOL_RE.test(String(raw || "").trim())

export const isSafeStaticImageFilename = (relName) =>
  Boolean(relName) &&
  !relName.includes("/") &&
  relName !== "." &&
  relName !== ".." &&
  !relName.includes("..") &&
  !/[\x00-\x1f\x7f\\?#\s]/.test(relName)

export const normalizeSafeProfileLinkHref = (section, rawHref) => {
  const trimmed = String(rawHref || "").trim()
  if (!trimmed || BLOCKED_LINK_PROTOCOL_RE.test(trimmed)) return null

  let candidate = trimmed
  if (!EXPLICIT_SCHEME_RE.test(candidate)) {
    if (section === "contact" && EMAIL_LIKE_RE.test(candidate)) {
      candidate = `mailto:${candidate}`
    } else if (section === "contact" && PHONE_LIKE_RE.test(candidate)) {
      candidate = `tel:${candidate.replace(/\s+/g, "")}`
    } else {
      candidate = `https://${candidate.replace(/^\/+/, "")}`
    }
  }

  if (BLOCKED_LINK_PROTOCOL_RE.test(candidate)) return null
  try {
    const parsed = new URL(candidate)
    const allowed = section === "contact" ? CONTACT_LINK_PROTOCOLS : SERVICE_LINK_PROTOCOLS
    if (!allowed.has(parsed.protocol)) return null
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.hostname) return null
    return parsed.toString()
  } catch {
    return null
  }
}

export const normalizeFallbackProfileImageUrl = (rawUrl) => {
  const trimmed = String(rawUrl || "").trim()
  if (!trimmed || trimmed === "/avatar.png") return "/avatar.png"
  if (trimmed.startsWith("/post-images/")) {
    const basePath = trimmed.split("#", 1)[0]
    const relName = basePath.slice("/post-images/".length)
    return isSafeStaticImageFilename(relName) ? trimmed : "/avatar.png"
  }
  const safeExternal = normalizeSafeProfileLinkHref("service", trimmed)
  return safeExternal && /^https?:\/\//i.test(trimmed) ? safeExternal : "/avatar.png"
}

const matchesDomain = (hostname, domain) => {
  const normalized = hostname.replace(/\.+$/, "")
  return normalized === domain || normalized.endsWith(`.${domain}`)
}

const inferLinkIcon = (section, label, href) => {
  if (section === "service") return "service"
  let protocol = ""
  let hostname = ""
  if (href) {
    try {
      const parsed = new URL(String(href))
      protocol = parsed.protocol.toLowerCase()
      hostname = parsed.hostname.toLowerCase()
    } catch {
      // Fall back to label-based inference for non-URL inputs.
    }
  }
  const normalizedLabel = String(label || "").toLowerCase()
  if (
    protocol === "mailto:" ||
    normalizedLabel.includes("email") ||
    normalizedLabel.includes("이메일") ||
    normalizedLabel.includes("mail")
  ) {
    return "mail"
  }
  if (protocol === "tel:" || normalizedLabel.includes("phone") || normalizedLabel.includes("전화")) {
    return "phone"
  }
  const isHttp = protocol === "http:" || protocol === "https:"
  if ((isHttp && matchesDomain(hostname, "github.com")) || normalizedLabel.includes("github")) return "github"
  if ((isHttp && matchesDomain(hostname, "linkedin.com")) || normalizedLabel.includes("linkedin")) return "linkedin"
  if ((isHttp && matchesDomain(hostname, "instagram.com")) || normalizedLabel.includes("instagram")) return "instagram"
  return "message"
}

export const normalizeLinkIcon = (rawIcon, section, label, href) => {
  const candidate = String(rawIcon || "").trim().toLowerCase()
  return candidate && KNOWN_ICON_NAMES.has(candidate) ? candidate : inferLinkIcon(section, label, href)
}
