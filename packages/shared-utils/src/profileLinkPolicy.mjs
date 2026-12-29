/**
 * Canonical profile card link URL protocol policy and 18-icon inference shared across
 * Notion profile sync scripts and public runtime components.
 */

export const PROFILE_LINK_ICON_NAMES = /*#__PURE__*/ Object.freeze([
  "service",
  "briefcase",
  "laptop",
  "rocket",
  "spark",
  "search",
  "tag",
  "camera",
  "question",
  "github",
  "linkedin",
  "mail",
  "message",
  "instagram",
  "globe",
  "link",
  "phone",
  "bell",
])

const KNOWN_ICON_NAMES = /*#__PURE__*/ new Set(PROFILE_LINK_ICON_NAMES)
const SERVICE_LINK_PROTOCOLS = /*#__PURE__*/ new Set(["http:", "https:"])
const CONTACT_LINK_PROTOCOLS = /*#__PURE__*/ new Set(["http:", "https:", "mailto:", "tel:"])

const BLOCKED_LINK_PROTOCOL_RE = /^(javascript|data|vbscript|file|blob):/i
export const BARE_URL_TEXT_RE =
  /^(?:https?:\/\/|mailto:|tel:|javascript:|data:|vbscript:|file:|blob:)/i
const EXPLICIT_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i
const EMAIL_LIKE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_LIKE_RE = /^\+?[0-9][0-9\s\-()]{6,}$/

export const isBlockedLinkProtocol = (raw) =>
  BLOCKED_LINK_PROTOCOL_RE.test(String(raw || "").trim())

export const isKnownProfileLinkIcon = (icon) =>
  typeof icon === "string" && KNOWN_ICON_NAMES.has(icon)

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
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.hostname) {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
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
  if (
    protocol === "tel:" ||
    normalizedLabel.includes("phone") ||
    normalizedLabel.includes("전화")
  ) {
    return "phone"
  }
  const isHttp = protocol === "http:" || protocol === "https:"
  if ((isHttp && matchesDomain(hostname, "github.com")) || normalizedLabel.includes("github")) {
    return "github"
  }
  if ((isHttp && matchesDomain(hostname, "linkedin.com")) || normalizedLabel.includes("linkedin")) {
    return "linkedin"
  }
  if (
    (isHttp && matchesDomain(hostname, "instagram.com")) ||
    normalizedLabel.includes("instagram")
  ) {
    return "instagram"
  }
  return "message"
}

export const normalizeLinkIcon = (rawIcon, section, label, href) => {
  const candidate = String(rawIcon || "").trim().toLowerCase()
  return candidate && KNOWN_ICON_NAMES.has(candidate)
    ? candidate
    : inferLinkIcon(section, label, href)
}
