/**
 * Shared callout/admonition token, emoji, and header parsing helpers for Notion sync,
 * snapshot seeding, and RSS/JSON feed HTML generation.
 * Canonical implementation lives in `packages/shared-utils/src/calloutSyntax.js`.
 */
export {
  CALLOUT_EMOJI_TO_KIND,
  CALLOUT_KIND_TO_LABEL_KO,
  CALLOUT_KIND_TO_NOTION,
  CALLOUT_TOKEN_TO_KIND,
  NOTION_EXPLICIT_QUOTE_MARKER,
  collectCalloutDirectiveBody,
  extractPromotedCalloutTitle,
  parseCalloutDirectiveOpening,
  parseCalloutHeaderLine,
  parseExplicitCalloutTokenHeader,
  stripOuterBoldDelimiters,
} from "../../packages/shared-utils/src/index.mjs"
