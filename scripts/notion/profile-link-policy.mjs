/**
 * URL protocol policy, icon inference, and default profile baseline shared by
 * the Notion profile parser and sync pipeline.
 * Canonical link/icon policy lives in `packages/shared-utils/src/profileLinkPolicy.mjs`.
 */
import {
  BARE_URL_TEXT_RE,
  isBlockedLinkProtocol,
  normalizeLinkIcon,
  normalizeSafeProfileLinkHref,
} from "../../packages/shared-utils/src/index.mjs"

export {
  BARE_URL_TEXT_RE,
  isBlockedLinkProtocol,
  normalizeLinkIcon,
  normalizeSafeProfileLinkHref,
}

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

export const isSafeStaticImageFilename = (relName) =>
  Boolean(relName) &&
  !relName.includes("/") &&
  relName !== "." &&
  relName !== ".." &&
  !relName.includes("..") &&
  !/[\x00-\x1f\x7f\\?#\s]/.test(relName)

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
