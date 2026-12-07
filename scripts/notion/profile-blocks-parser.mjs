/**
 * Pure parser that maps a Notion `프로필` page and its block tree into
 * the normalized `content/profile.json` schema.
 */
import { richTextToPlainText } from "./notion-blocks-to-markdown.mjs"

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
  "github", "linkedin", "mail", "message", "kakao", "instagram", "globe", "link", "phone", "bell",
])

const SERVICE_LINK_PROTOCOLS = new Set(["http:", "https:"])
const CONTACT_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"])
const BLOCKED_LINK_PROTOCOL_RE = /^(javascript|data|vbscript|file|blob):/i
const EXPLICIT_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i
const EMAIL_LIKE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_LIKE_RE = /^\+?[0-9][0-9\s\-()]{6,}$/

const buildAliasMap = (entries) => {
  const map = new Map()
  for (const [target, aliases] of entries) {
    for (const alias of aliases) map.set(alias, target)
  }
  return map
}

const BASIC_KEY_ALIASES = buildAliasMap([
  ["username", ["사용자명", "아이디", "계정", "username"]],
  ["name", ["이름", "성명", "name"]],
  ["nickname", ["닉네임", "별명", "표시이름", "nickname"]],
  ["profileRole", ["프로필직무", "직무", "역할", "profilerole", "role"]],
  ["aboutRole", ["소개직무", "소개역할", "about직무", "aboutrole"]],
  ["aboutHeadline", ["소개헤드라인", "about헤드라인", "헤드라인", "aboutheadline", "headline"]],
  ["blogTitle", ["블로그제목", "사이트제목", "블로그명", "blogtitle"]],
  ["homeIntroTitle", ["홈소개제목", "홈제목", "홈인트로제목", "homeintrotitle"]],
  ["homeIntroDescription", ["홈소개설명", "홈설명", "홈인트로설명", "homeintrodescription"]],
  ["aboutProjectSectionTitle", ["프로젝트섹션제목", "프로젝트제목", "aboutprojectsectiontitle"]],
  ["profileImageUrl", ["프로필이미지", "아바타", "이미지", "profileimageurl", "profileimage", "avatar"]],
  ["profileBio", ["프로필소개", "한줄소개", "사이드바소개", "profilebio"]],
  ["aboutBio", ["소개본문", "자기소개", "aboutbio"]],
])

const SECTION_KIND_ALIASES = buildAliasMap([
  ["image", ["프로필이미지", "아바타", "profileimage", "avatar"]],
  ["basic", ["기본정보", "프로필정보", "basicinfo", "profileinfo", "profile"]],
  ["profileBio", ["프로필소개", "한줄소개", "사이드바소개", "profilebio"]],
  ["aboutBio", ["소개본문", "자기소개", "소개", "aboutbio", "about"]],
  ["projects", ["프로젝트", "주요프로젝트", "projects", "aboutprojects"]],
  ["serviceLinks", ["서비스링크", "서비스", "servicelinks", "services"]],
  ["contactLinks", ["연락처링크", "연락처", "소셜링크", "contactlinks", "contact"]],
  ["aboutSectionsContainer", ["소개섹션", "추가섹션", "aboutsections"]],
])

const BASIC_TABLE_HEADER_KEYS = new Set(["항목", "필드", "속성", "구분", "키", "key", "field", "property", "item"])
const BASIC_TABLE_HEADER_VALS = new Set(["값", "내용", "value", "content"])

const normalizeKey = (raw) =>
  String(raw || "").normalize("NFC").toLowerCase().replace(/[\s_-]+/g, "").trim()

const getBlockRichText = (block) => {
  if (!block || typeof block !== "object") return []
  const payload = block[block.type]
  return Array.isArray(payload?.rich_text) ? payload.rich_text : []
}

const getBlockPlainText = (block) => richTextToPlainText(getBlockRichText(block)).replace(/\r\n/g, "\n").trim()

const extractRichTextLinkInfo = (richText) => {
  if (!Array.isArray(richText)) return { text: "", href: "", linkedText: "" }
  const text = richTextToPlainText(richText).replace(/\r\n/g, "\n").trim()
  for (const item of richText) {
    if (!item || typeof item !== "object") continue
    const explicitHref =
      item.href ||
      item.text?.link?.url ||
      (item.type === "mention" ? item.mention?.link_preview?.url || item.mention?.link_mention?.href : "") ||
      ""
    if (typeof explicitHref === "string" && explicitHref.trim()) {
      const linkedText =
        typeof item.plain_text === "string"
          ? item.plain_text.trim()
          : typeof item.text?.content === "string"
            ? item.text.content.trim()
            : ""
      return { text, href: explicitHref.trim(), linkedText }
    }
  }
  return { text, href: "", linkedText: "" }
}

const extractFileOrExternalUrl = (mediaObj) => {
  if (!mediaObj || typeof mediaObj !== "object") return ""
  if (mediaObj.type === "file" && typeof mediaObj.file?.url === "string") return mediaObj.file.url.trim()
  if (mediaObj.type === "external" && typeof mediaObj.external?.url === "string") return mediaObj.external.url.trim()
  return ""
}

const findFirstImageBlockUrl = (blocks) => {
  if (!Array.isArray(blocks)) return ""
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue
    if (block.type === "image") {
      const url = extractFileOrExternalUrl(block.image)
      if (url) return url
    }
    if (Array.isArray(block.children) && block.children.length > 0) {
      const nested = findFirstImageBlockUrl(block.children)
      if (nested) return nested
    }
  }
  return ""
}

export const isBlockedLinkProtocol = (raw) => BLOCKED_LINK_PROTOCOL_RE.test(String(raw || "").trim())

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

const inferLinkIcon = (section, label, href) => {
  if (section === "service") return "service"
  const probe = `${label} ${href}`.toLowerCase()
  if (probe.includes("mailto:") || probe.includes("email") || probe.includes("이메일") || probe.includes("mail")) {
    return "mail"
  }
  if (probe.includes("tel:") || probe.includes("phone") || probe.includes("전화")) return "phone"
  if (probe.includes("github.com") || probe.includes("github")) return "github"
  if (probe.includes("linkedin.com") || probe.includes("linkedin")) return "linkedin"
  if (probe.includes("instagram.com") || probe.includes("instagram")) return "instagram"
  if (probe.includes("kakao")) return "kakao"
  return "message"
}

const normalizeLinkIcon = (rawIcon, section, label, href) => {
  const candidate = String(rawIcon || "").trim().toLowerCase()
  return candidate && KNOWN_ICON_NAMES.has(candidate) ? candidate : inferLinkIcon(section, label, href)
}

const parseBasicInfoBlocks = (blocks) => {
  /** @type {Record<string, string>} */
  const fields = {}
  const presentKeys = new Set()

  const recordField = (rawKey, rawVal) => {
    const mapped = BASIC_KEY_ALIASES.get(normalizeKey(rawKey))
    if (!mapped) return
    fields[mapped] = String(rawVal ?? "").replace(/\r\n/g, "\n").trim()
    presentKeys.add(mapped)
  }

  for (const block of blocks) {
    if (!block || typeof block !== "object" || block.type === "callout") continue

    if (block.type === "table") {
      const rows = (block.children || []).filter((child) => child?.type === "table_row")
      for (let i = 0; i < rows.length; i += 1) {
        const cells = rows[i].table_row?.cells || []
        if (cells.length < 2) continue
        const keyText = richTextToPlainText(cells[0]).trim()
        const valInfo = extractRichTextLinkInfo(cells[1])
        const normKey = normalizeKey(keyText)
        if (i === 0 && BASIC_TABLE_HEADER_KEYS.has(normKey) && BASIC_TABLE_HEADER_VALS.has(normalizeKey(valInfo.text))) {
          continue
        }
        const mapped = BASIC_KEY_ALIASES.get(normKey)
        recordField(keyText, mapped === "profileImageUrl" && valInfo.href ? valInfo.href : valInfo.text)
      }
      continue
    }

    if (block.type === "bulleted_list_item" || block.type === "numbered_list_item" || block.type === "paragraph") {
      const info = extractRichTextLinkInfo(getBlockRichText(block))
      const sepIndex = info.text.indexOf(":")
      if (sepIndex <= 0) continue
      const keyPart = info.text.slice(0, sepIndex).trim()
      const valPart = info.text.slice(sepIndex + 1).trim()
      const mapped = BASIC_KEY_ALIASES.get(normalizeKey(keyPart))
      if (mapped) recordField(keyPart, mapped === "profileImageUrl" && info.href ? info.href : valPart)
    }
  }

  return { fields, presentKeys }
}

const BIO_BLOCK_TYPES = new Set(["paragraph", "quote", "bulleted_list_item", "numbered_list_item"])
const LIST_ITEM_BLOCK_TYPES = new Set(["bulleted_list_item", "numbered_list_item", "to_do", "paragraph"])

const collectBlockTexts = (blocks, allowedTypes) => {
  const lines = []
  for (const block of blocks) {
    if (!block || typeof block !== "object" || !allowedTypes.has(block.type)) continue
    const text = getBlockPlainText(block)
    if (text) lines.push(text)
  }
  return lines
}

const parseMultilineBioBlocks = (blocks) => collectBlockTexts(blocks, BIO_BLOCK_TYPES).join("\n")

const PROJECT_COL_ALIASES = buildAliasMap([
  ["id", ["id"]],
  ["name", ["이름", "프로젝트", "프로젝트명", "name", "title"]],
  ["role", ["역할", "role"]],
  ["summary", ["요약", "설명", "summary", "description"]],
  ["href", ["링크", "url", "href", "주소"]],
  ["linkLabel", ["링크라벨", "라벨", "버튼", "linklabel", "label"]],
])

const buildNormalizedProject = (raw, index) => {
  const name = String(raw.name || "").trim()
  const summary = String(raw.summary || "").trim()
  const role = String(raw.role || "").trim()
  const safeHref = raw.href ? normalizeSafeProfileLinkHref("service", raw.href) || "" : ""
  const explicitLabel = String(raw.linkLabel || "").trim()
  const inferredLabel =
    safeHref && raw.linkedText && raw.linkedText !== raw.href && raw.linkedText !== safeHref
      ? raw.linkedText
      : ""
  const linkLabel = safeHref ? explicitLabel || inferredLabel || "링크 보기" : ""
  if (!name && !summary && !role && !safeHref) return null
  return { id: String(raw.id || "").trim() || `project-${index + 1}`, name, summary, role, href: safeHref, linkLabel }
}

const parseTableRowsWithHeaders = (block, colAliasMap, getFallbackCols) => {
  const rows = (block.children || []).filter((child) => child?.type === "table_row")
  if (rows.length === 0) return []
  const firstCells = rows[0].table_row?.cells || []
  const headerCols = firstCells.map((cell) => colAliasMap.get(normalizeKey(richTextToPlainText(cell))) || null)
  const hasHeader = headerCols.some((col) => col !== null)
  const colMap = hasHeader ? headerCols : getFallbackCols(firstCells.length)
  const records = []

  for (let r = hasHeader ? 1 : 0; r < rows.length; r += 1) {
    const cells = rows[r].table_row?.cells || []
    /** @type {Record<string, { text: string, href: string, linkedText: string }>} */
    const record = {}
    for (let c = 0; c < cells.length && c < colMap.length; c += 1) {
      const field = colMap[c]
      if (field) record[field] = extractRichTextLinkInfo(cells[c])
    }
    records.push(record)
  }
  return records
}

const parseProjectsBlocks = (blocks) => {
  const projects = []
  for (const block of blocks) {
    if (!block || block.type !== "table") continue
    const records = parseTableRowsWithHeaders(
      block,
      PROJECT_COL_ALIASES,
      () => ["name", "role", "summary", "href", "linkLabel"]
    )
    for (const rec of records) {
      const normalized = buildNormalizedProject(
        {
          id: rec.id?.text || "",
          name: rec.name?.text || "",
          role: rec.role?.text || "",
          summary: rec.summary?.text || "",
          href: rec.href?.href || rec.href?.text || "",
          linkLabel: rec.linkLabel?.text || "",
          linkedText: rec.href?.linkedText || "",
        },
        projects.length
      )
      if (normalized) projects.push(normalized)
    }
  }
  if (projects.length > 0) return projects

  // Fallback: heading_3 per project with bulleted key-value details or summary paragraph.
  let current = null
  const flushCurrent = () => {
    if (!current) return
    const normalized = buildNormalizedProject(current, projects.length)
    if (normalized) projects.push(normalized)
    current = null
  }

  for (const block of blocks) {
    if (!block || typeof block !== "object" || block.type === "callout") continue
    if (block.type === "heading_3") {
      flushCurrent()
      const info = extractRichTextLinkInfo(getBlockRichText(block))
      current = { id: "", name: info.text, role: "", summary: "", href: info.href || "", linkLabel: "", linkedText: info.linkedText }
      continue
    }
    if (!current) continue
    if (block.type === "bulleted_list_item" || block.type === "numbered_list_item") {
      const info = extractRichTextLinkInfo(getBlockRichText(block))
      const sep = info.text.indexOf(":")
      if (sep > 0) {
        const field = PROJECT_COL_ALIASES.get(normalizeKey(info.text.slice(0, sep)))
        const val = info.text.slice(sep + 1).trim()
        if (field === "href") {
          current.href = info.href || val
          current.linkedText = info.linkedText
        } else if (field) {
          current[field] = val
        }
      } else if (!current.summary && info.text) {
        current.summary = info.text
      }
    } else if (block.type === "paragraph") {
      const text = getBlockPlainText(block)
      if (text) current.summary = current.summary ? `${current.summary}\n${text}` : text
    }
  }
  flushCurrent()
  return projects
}

const LINK_COL_ALIASES = buildAliasMap([
  ["icon", ["아이콘", "icon"]],
  ["label", ["이름", "라벨", "제목", "label", "name"]],
  ["href", ["url", "링크", "href", "주소"]],
])

const parseLinkItemsBlocks = (blocks, section) => {
  const links = []
  const pushLink = (rawIcon, rawLabel, rawHref) => {
    const label = String(rawLabel || "").trim()
    const safeHref = normalizeSafeProfileLinkHref(section, rawHref)
    if (!label || !safeHref) return
    links.push({ icon: normalizeLinkIcon(rawIcon, section, label, safeHref), label, href: safeHref })
  }

  for (const block of blocks) {
    if (!block || typeof block !== "object" || block.type === "callout") continue

    if (block.type === "table") {
      const records = parseTableRowsWithHeaders(
        block,
        LINK_COL_ALIASES,
        (cols) => (cols >= 3 ? ["icon", "label", "href"] : ["label", "href"])
      )
      for (const rec of records) {
        pushLink(rec.icon?.text || "", rec.label?.text || "", rec.href?.href || rec.href?.text || "")
      }
      continue
    }

    if (block.type === "bulleted_list_item" || block.type === "numbered_list_item" || block.type === "paragraph") {
      const info = extractRichTextLinkInfo(getBlockRichText(block))
      if (!info.text) continue
      const pipeParts = info.text.split("|").map((part) => part.trim())
      if (pipeParts.length >= 3) {
        pushLink(pipeParts[0], pipeParts[1], info.href || pipeParts[2])
      } else if (pipeParts.length === 2) {
        pushLink("", pipeParts[0], info.href || pipeParts[1])
      } else if (info.href) {
        pushLink("", info.linkedText || info.text, info.href)
      } else {
        const colonMatch = info.text.match(/^([^:]+):\s*(.+)$/)
        if (colonMatch) pushLink("", colonMatch[1], colonMatch[2])
      }
    }
  }

  return links
}

const collectListSectionItems = (blocks) => collectBlockTexts(blocks, LIST_ITEM_BLOCK_TYPES)

/**
 * Parses a Notion profile page and its block tree into a normalized `content/profile.json`
 * payload plus the highest-precedence raw profile image URL candidate.
 */
export const parseNotionProfilePage = ({
  page = null,
  blocks = [],
  existingProfile = null,
  now = new Date(),
} = {}) => {
  const base = {
    ...DEFAULT_PROFILE_BASE,
    ...(existingProfile && typeof existingProfile === "object" ? existingProfile : {}),
  }

  const preambleBlocks = []
  const rawSections = []
  let currentSection = null
  let pendingDivider = false

  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (!block || typeof block !== "object") continue
    if (block.type === "divider") {
      if (currentSection) currentSection.blocks.push(block)
      pendingDivider = true
      continue
    }
    if (block.type === "heading_2" || block.type === "heading_1") {
      currentSection = { title: getBlockPlainText(block), dividerBefore: pendingDivider, blocks: [] }
      rawSections.push(currentSection)
      pendingDivider = false
      continue
    }
    if (block.type !== "paragraph" || getBlockPlainText(block).length > 0) pendingDivider = false
    if (currentSection) currentSection.blocks.push(block)
    else preambleBlocks.push(block)
  }

  let basicFields = {}
  const basicPresentKeys = new Set()
  let recognizedSectionCount = 0

  for (const section of rawSections) {
    if (SECTION_KIND_ALIASES.get(normalizeKey(section.title)) === "basic") {
      const parsed = parseBasicInfoBlocks(section.blocks)
      basicFields = { ...basicFields, ...parsed.fields }
      for (const k of parsed.presentKeys) basicPresentKeys.add(k)
      recognizedSectionCount += 1
    }
  }

  const customProjectHeadingKey = basicPresentKeys.has("aboutProjectSectionTitle")
    ? normalizeKey(basicFields.aboutProjectSectionTitle)
    : ""

  let imageSectionUrl = ""
  let profileBioFromSection = null
  let aboutBioFromSection = null
  let projectsFromSection = null
  let projectsSectionHeading = ""
  let serviceLinksFromSection = null
  let contactLinksFromSection = null
  const aboutSectionsList = []
  let sawAboutSections = false

  for (const section of rawSections) {
    const normTitle = normalizeKey(section.title)
    let kind = SECTION_KIND_ALIASES.get(normTitle) || null
    if (!kind && customProjectHeadingKey && normTitle === customProjectHeadingKey) kind = "projects"

    if (kind === "basic") continue
    if (kind === "image") {
      recognizedSectionCount += 1
      const found = findFirstImageBlockUrl(section.blocks)
      if (found && !imageSectionUrl) imageSectionUrl = found
    } else if (kind === "profileBio") {
      recognizedSectionCount += 1
      profileBioFromSection = parseMultilineBioBlocks(section.blocks)
    } else if (kind === "aboutBio") {
      recognizedSectionCount += 1
      aboutBioFromSection = parseMultilineBioBlocks(section.blocks)
    } else if (kind === "projects") {
      recognizedSectionCount += 1
      projectsSectionHeading = section.title.trim()
      projectsFromSection = parseProjectsBlocks(section.blocks)
    } else if (kind === "serviceLinks") {
      recognizedSectionCount += 1
      serviceLinksFromSection = parseLinkItemsBlocks(section.blocks, "service")
    } else if (kind === "contactLinks") {
      recognizedSectionCount += 1
      contactLinksFromSection = parseLinkItemsBlocks(section.blocks, "contact")
    } else if (kind === "aboutSectionsContainer") {
      recognizedSectionCount += 1
      sawAboutSections = true
      let subSection = null
      let subPendingDivider = false
      const pushSub = () => {
        if (!subSection) return
        const items = collectListSectionItems(subSection.blocks)
        if (subSection.title && items.length > 0) {
          aboutSectionsList.push({
            id: `section-${aboutSectionsList.length + 1}`,
            title: subSection.title,
            items,
            dividerBefore: subSection.dividerBefore,
          })
        }
        subSection = null
      }
      for (const blk of section.blocks) {
        if (blk?.type === "divider") {
          subPendingDivider = true
        } else if (blk?.type === "heading_3") {
          pushSub()
          subSection = { title: getBlockPlainText(blk), dividerBefore: subPendingDivider, blocks: [] }
          subPendingDivider = false
        } else if (subSection) {
          subSection.blocks.push(blk)
        }
      }
      pushSub()
    } else {
      const items = collectListSectionItems(section.blocks)
      if (section.title && items.length > 0) {
        recognizedSectionCount += 1
        sawAboutSections = true
        aboutSectionsList.push({
          id: `section-${aboutSectionsList.length + 1}`,
          title: section.title.trim(),
          items,
          dividerBefore: section.dividerBefore,
        })
      }
    }
  }

  // Image precedence: body image block > page.icon (file/external) > page.cover > basic info > existing
  const explicitImageUrl =
    imageSectionUrl ||
    findFirstImageBlockUrl(preambleBlocks) ||
    extractFileOrExternalUrl(page?.icon) ||
    extractFileOrExternalUrl(page?.cover) ||
    (basicPresentKeys.has("profileImageUrl") ? basicFields.profileImageUrl : "")

  const pickScalar = (key, fallback = base[key]) =>
    basicPresentKeys.has(key) ? basicFields[key] : String(fallback ?? "")

  const username = pickScalar("username") || "aquila"
  const name = pickScalar("name") || username
  const nickname = pickScalar("nickname") || name
  const profileRole = pickScalar("profileRole")
  const aboutRole = basicPresentKeys.has("aboutRole")
    ? basicFields.aboutRole
    : String(base.aboutRole ?? profileRole)

  const profile = {
    username,
    name,
    nickname,
    modifiedAt:
      String(page?.last_edited_time || "").trim() ||
      String(base.modifiedAt || "").trim() ||
      now.toISOString(),
    profileImageUrl:
      explicitImageUrl || String(base.profileImageUrl || "/avatar.png").trim() || "/avatar.png",
    profileRole,
    profileBio: profileBioFromSection !== null ? profileBioFromSection : pickScalar("profileBio"),
    aboutHeadline: pickScalar("aboutHeadline"),
    aboutRole,
    aboutBio: aboutBioFromSection !== null ? aboutBioFromSection : pickScalar("aboutBio"),
    aboutSections: sawAboutSections ? aboutSectionsList : Array.isArray(base.aboutSections) ? base.aboutSections : [],
    aboutProjectSectionTitle: basicPresentKeys.has("aboutProjectSectionTitle")
      ? basicFields.aboutProjectSectionTitle
      : projectsSectionHeading || String(base.aboutProjectSectionTitle ?? "프로젝트"),
    aboutProjects:
      projectsFromSection !== null ? projectsFromSection : Array.isArray(base.aboutProjects) ? base.aboutProjects : [],
    blogTitle: pickScalar("blogTitle") || DEFAULT_PROFILE_BASE.blogTitle,
    homeIntroTitle: pickScalar("homeIntroTitle"),
    homeIntroDescription: pickScalar("homeIntroDescription"),
    blogDesign: "legacy",
    legacyBlogScheme: "light",
    serviceLinks: serviceLinksFromSection ?? (Array.isArray(base.serviceLinks) ? base.serviceLinks : []),
    contactLinks: contactLinksFromSection ?? (Array.isArray(base.contactLinks) ? base.contactLinks : []),
  }

  return { profile, explicitImageUrl, recognizedSectionCount }
}
