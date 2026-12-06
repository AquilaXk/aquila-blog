const path = require("path")

/** Prefer package source over the yarn `file:` node_modules copy, which goes stale on cached installs. */
const sharedUiTokensEntry = path.resolve(__dirname, "packages/shared-ui-tokens/src/index.js")

module.exports = {
  /** Pure static export for GitHub Pages (`out/`). */
  output: "export",
  /** Enable Next.js SWC compiler Emotion transform for optimized styles and bundle reduction. */
  compiler: {
    emotion: true,
  },
  images: {
    unoptimized: true,
  },
  /**
   * @param {import("webpack").Configuration} config
   */
  webpack(config) {
    config.resolve = config.resolve || {}
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      "@shared/ui-tokens": sharedUiTokensEntry,
    }

    return config
  },
}
