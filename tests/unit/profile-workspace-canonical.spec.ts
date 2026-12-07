import { expect, test } from "@playwright/test"
import { normalizeProfileWorkspaceContent, type ProfileWorkspaceContent } from "../../src/libs/profileWorkspace"
import { isExternalHref, isHttpHref } from "../../src/routes/About/AboutPageModel"

const workspace: ProfileWorkspaceContent = {
  profileImageUrl: "", profileRole: "", profileBio: "", aboutHeadline: "", aboutRole: "",
  aboutBio: "", aboutSections: [{ id: "notes", title: "Projects", items: ["aquila-blog"], dividerBefore: true }],
  aboutProjectSectionTitle: "", aboutProjects: [], blogTitle: "", homeIntroTitle: "",
  homeIntroDescription: "", blogDesign: "legacy", legacyBlogScheme: "light", serviceLinks: [], contactLinks: [],
}

test("canonical empty projects are not reconstructed from section titles or presets", () => {
  expect(normalizeProfileWorkspaceContent(workspace)).toEqual(workspace)
})

test("explicit projects do not consume a similarly named content section", () => {
  const content = { ...workspace, aboutProjects: [{
    id: "explicit", name: "Project", summary: "", role: "", href: "", linkLabel: "",
  }] }
  expect(normalizeProfileWorkspaceContent(content)).toEqual(content)
})

test("about link helpers separate http(s) new-tab links from mailto/tel contact links", () => {
  expect(isExternalHref("https://github.com/AquilaXk")).toBe(true)
  expect(isExternalHref("mailto:aquila@aquilaxk.site")).toBe(true)
  expect(isExternalHref("tel:+821012345678")).toBe(true)
  expect(isHttpHref("https://github.com/AquilaXk")).toBe(true)
  expect(isHttpHref("http://example.com")).toBe(true)
  expect(isHttpHref("mailto:aquila@aquilaxk.site")).toBe(false)
  expect(isHttpHref("tel:+821012345678")).toBe(false)
})
