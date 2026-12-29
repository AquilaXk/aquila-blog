import type { AdminProfile } from "src/types/adminProfile"
import { resolveRenderableProfileLinkHref } from "src/libs/utils/profileCardLinks"

export type AboutListSection = {
  title: string
  items: string[]
  hasDivider: boolean
}

export type AboutTimelineItem = {
  label: string
  date: string
}

export type AboutProjectItem = {
  id: string
  name: string
  summary: string
  role: string
  safeHref: string
  linkLabel: string
}

export type AboutSocialLink = {
  label: string
  safeHref: string
}

export type AboutPageViewModel = {
  blogTitle: string
  displayName: string
  displayHeadline: string
  displayRole: string
  displayBio: string
  profileImageSrc: string
  allSocialLinks: AboutSocialLink[]
  aboutSameAs: string[]
  projectSectionTitle: string
  projectItems: AboutProjectItem[]
  timelineTitle: string | null
  timelineItems: AboutTimelineItem[]
  supplementalSections: AboutListSection[]
}

const DEFAULT_ABOUT_HEADLINE = "이유를 먼저 따지고, 운영 가능한 시스템을 설계합니다."

export const normalizeSectionTitle = (title: string) => title.replace(/\s+/g, "").toLowerCase()

export const isTimelineSection = (title: string) =>
  /이력|자격|journey|timeline|credential/.test(normalizeSectionTitle(title))

export const parseTimelineItem = (item: string): AboutTimelineItem => {
  const match = item.match(/^(.*?)(?:\s*\[([0-9./-]+)\])?$/)
  return {
    label: (match?.[1] || item).trim(),
    date: (match?.[2] || "").trim(),
  }
}

export const isHttpHref = (href: string) => href.startsWith("https://") || href.startsWith("http://")

export const isExternalHref = (href: string) =>
  isHttpHref(href) || href.startsWith("mailto:") || href.startsWith("tel:")

export const buildAboutPageViewModel = (
  adminProfile: AdminProfile,
  fallbackBlogTitle: string
): AboutPageViewModel => {
  const displayName = adminProfile.nickname || adminProfile.name
  const displayHeadline = adminProfile.aboutHeadline?.trim() || DEFAULT_ABOUT_HEADLINE
  const displayRole = adminProfile.aboutRole || ""
  const displayBio = adminProfile.aboutBio || ""
  const profileImageSrc = adminProfile.profileImageUrl
  const blogTitle = adminProfile.blogTitle || fallbackBlogTitle

  const seenSectionTitles = new Set<string>()
  const aboutDetailSections: AboutListSection[] = (adminProfile.aboutSections || [])
    .filter((section) => {
      const normalized = normalizeSectionTitle(section?.title ?? "")
      if (!normalized || seenSectionTitles.has(normalized)) return false
      seenSectionTitles.add(normalized)
      return true
    })
    .map((section) => ({
      title: section.title,
      items: section.items || [],
      hasDivider: Boolean(section.dividerBefore),
    }))

  const contactLinks: AboutSocialLink[] = (adminProfile.contactLinks || [])
    .map((item) => {
      const safeHref = resolveRenderableProfileLinkHref("contact", item.href)
      return safeHref && isExternalHref(safeHref) ? { label: item.label, safeHref } : null
    })
    .filter((item): item is AboutSocialLink => Boolean(item))

  const serviceLinks: AboutSocialLink[] = (adminProfile.serviceLinks || [])
    .map((item) => {
      const safeHref = resolveRenderableProfileLinkHref("service", item.href)
      return safeHref && isHttpHref(safeHref) ? { label: item.label, safeHref } : null
    })
    .filter((item): item is AboutSocialLink => Boolean(item))

  const seenSocialHrefs = new Set<string>()
  const allSocialLinks = [...contactLinks, ...serviceLinks].filter((item) => {
    const key = item.safeHref.trim().replace(/\/+$/, "").toLowerCase()
    if (!key || seenSocialHrefs.has(key)) return false
    seenSocialHrefs.add(key)
    return true
  })

  const aboutSameAs = [...contactLinks, ...serviceLinks]
    .map((item) => item.safeHref)
    .filter((href) => isHttpHref(href))

  const timelineSection = aboutDetailSections.find((section) => isTimelineSection(section.title))
  const supplementalSections = aboutDetailSections.filter((section) => section !== timelineSection)
  const projectSectionTitle = adminProfile.aboutProjectSectionTitle?.trim() || "Projects"
  const projectItems: AboutProjectItem[] = (adminProfile.aboutProjects || []).map((project, index) => {
    const safeHref = resolveRenderableProfileLinkHref("service", project.href) || ""
    return {
      id: project.id?.trim() || `project-${index + 1}`,
      name: project.name,
      summary: project.summary,
      role: project.role,
      safeHref,
      linkLabel: project.linkLabel || "",
    }
  })
  const timelineItems = (timelineSection?.items || []).map(parseTimelineItem)

  return {
    blogTitle,
    displayName,
    displayHeadline,
    displayRole,
    displayBio,
    profileImageSrc,
    allSocialLinks,
    aboutSameAs,
    projectSectionTitle,
    projectItems,
    timelineTitle: timelineSection?.title ?? null,
    timelineItems,
    supplementalSections,
  }
}
