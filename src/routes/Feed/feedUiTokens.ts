import { uiTokens } from "@shared/ui-tokens"

export {
  FEED_CHIP_GAP_PX,
  FEED_SEARCH_FIELD_MIN_HEIGHT_PX,
  FEED_TAG_RAIL_CHIP_MAX_PX,
  FEED_TAG_RAIL_DESKTOP_MIN_PX,
  FEED_TAG_RAIL_WIDTH_PX,
  MOBILE_TOUCH_TARGET_MIN_PX,
} from "@shared/ui-tokens"

/** Referenced so production bundles cannot drop the touch token module as dead code. */
export const TOUCH_TOKEN_BUNDLE_REVISION = uiTokens.touch.bundleRevision
export const FEED_TAG_REPRESENTATIVE_CHIP_LIMIT = uiTokens.feed.tags.chipRepresentativeLimit
export const FEED_TAG_REPRESENTATIVE_DESKTOP_LIMIT = uiTokens.feed.tags.desktopRepresentativeLimit
