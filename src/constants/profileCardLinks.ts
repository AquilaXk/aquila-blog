import { normalizeSafeProfileLinkHref } from "@shared/utils"
import type { IconName } from "src/components/icons/AppIcon"

export type ProfileCardLinkItem = {
  icon: IconName
  label: string
  href: string
}

export type ProfileCardLinkSection = "service" | "contact"

export const getRenderableProfileLinkHref = (
  section: ProfileCardLinkSection,
  href: string
): string | null => normalizeSafeProfileLinkHref(section, href)
