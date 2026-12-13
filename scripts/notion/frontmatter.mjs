/**
 * Cleanroom JSON frontmatter parser and serializer (`---\\n{...}\\n---\\n\\nbody`).
 * Canonical implementation lives in `packages/shared-utils/src/frontmatter.js`.
 */
export {
  MAX_FRONTMATTER_BYTES,
  parseJsonFrontmatter,
  serializeJsonFrontmatter,
  splitFrontmatter,
} from "../../packages/shared-utils/src/index.mjs"
