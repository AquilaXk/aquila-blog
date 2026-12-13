/**
 * Lightweight static HTML renderer for pre-rendered SSG blog posts.
 * Renders trusted pre-rendered HTML synchronously for deterministic SSR output while
 * deferring interactive DOM enhancers (Mermaid runtime, lightbox, code toolbar, hover previews)
 * into a client-only chunk so `/posts/[id]` stays within its first-load JS budget.
 */
import { type FC, memo, useMemo, useRef } from "react"
import dynamic from "next/dynamic"
import MarkdownRendererRoot from "src/libs/markdown/components/MarkdownRendererRoot"
import { hashString } from "src/libs/markdown/renderingCodeModel"
import type { InternalLinkPreviewItem } from "src/libs/markdown/internalWikilinkResolver"
import type { TrustedContentHtml } from "src/types"

const StaticPostHtmlClientEnhancer = dynamic(
  () => import("src/libs/markdown/StaticPostHtmlClientEnhancer"),
  { ssr: false }
)

export type StaticPostHtmlRendererProps = {
  trustedContentHtml: TrustedContentHtml
  forceScheme?: "light" | "dark"
  disableMermaid?: boolean
  internalLinkPreviews?: Readonly<Record<string, InternalLinkPreviewItem>>
}

const StaticPostHtmlRendererComponent: FC<StaticPostHtmlRendererProps> = ({
  trustedContentHtml,
  forceScheme = "light",
  disableMermaid = false,
  internalLinkPreviews,
}) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const resolvedHtml = useMemo(() => trustedContentHtml.html.trim(), [trustedContentHtml.html])
  const renderKey = useMemo(
    () => `static:${resolvedHtml.length}:${hashString(resolvedHtml)}`,
    [resolvedHtml]
  )
  const hasMath = useMemo(() => resolvedHtml.includes("katex"), [resolvedHtml])
  const htmlPayload = useMemo(() => ({ __html: resolvedHtml }), [resolvedHtml])

  return (
    <>
      <MarkdownRendererRoot
        ref={rootRef}
        className="aq-markdown"
        data-force-scheme={forceScheme}
        dangerouslySetInnerHTML={htmlPayload}
      />
      <StaticPostHtmlClientEnhancer
        rootRef={rootRef}
        renderKey={renderKey}
        hasMath={hasMath}
        forceScheme={forceScheme}
        disableMermaid={disableMermaid}
        internalLinkPreviews={internalLinkPreviews}
      />
    </>
  )
}

StaticPostHtmlRendererComponent.displayName = "StaticPostHtmlRenderer"

const StaticPostHtmlRenderer = memo(StaticPostHtmlRendererComponent)

export default StaticPostHtmlRenderer
