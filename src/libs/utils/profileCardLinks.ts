import { normalizeSafeProfileLinkHref } from "@shared/utils"
import type { ProfileCardLinkSection } from "src/constants/profileCardLinks"

export const resolveRenderableProfileLinkHref = (
  section: ProfileCardLinkSection,
  href: string
): string | null => normalizeSafeProfileLinkHref(section, href)
