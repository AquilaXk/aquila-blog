import fs from "node:fs"
import path from "node:path"
import { expect, test } from "@playwright/test"
import {
  buildMermaidDownloadFilename,
  detectMermaidDiagramType,
} from "../../src/libs/markdown/mermaidDiagramMeta"
import {
  MAX_MERMAID_EXPORT_DIMENSION_PX,
  MAX_MERMAID_EXPORT_PIXELS,
  canCopyPngToClipboard,
  computeSafeExportCanvasSize,
  copyMermaidPngToClipboard,
  prepareStandaloneMermaidSvg,
} from "../../src/libs/markdown/mermaidOverlayExport"
import {
  INLINE_MERMAID_MAX_ZOOM,
  INLINE_MERMAID_MIN_ZOOM,
  attachInlineMermaidPanZoom,
  mountInlineMermaidHudDom,
  wasInlineMermaidRecentlyDragged,
} from "../../src/libs/markdown/mermaidInlinePanZoom"
import {
  computeMinimapProjection,
  minimapPointToPan,
} from "../../src/libs/markdown/mermaidOverlayMinimap"
import {
  MAX_MERMAID_HIGHLIGHT_LINES,
  tokenizeMermaidSource,
} from "../../src/libs/markdown/mermaidSyntaxHighlight"
import {
  MAX_MERMAID_ZOOM,
  MIN_MERMAID_ZOOM,
  attachInteractiveDiagramPanZoom,
  computeFitScale,
} from "../../src/libs/markdown/mermaidPanZoom"
import {
  handleZoomShortcutKey,
  openMermaidOverlay,
  resolveOverlayTranslations,
} from "../../src/libs/markdown/mermaidRuntimeOverlay"
import { buildMermaidOverlayCss } from "../../src/libs/markdown/mermaidOverlayStyles"
import { renderMermaidBlockHtml } from "../../src/libs/markdown/staticMarkdownShiki.server"

const createMockDomNode = (tag: string): any => {
  const listeners = new Map<string, Array<(e: any) => void>>()
  const children: any[] = []
  const attrs: Record<string, string> = {}
  const dataset: Record<string, string> = {}
  const style: Record<string, any> = {
    setProperty(k: string, v: string) {
      this[k] = v
    },
  }
  let ownText = ""
  const el: any = {
    tagName: tag.toUpperCase(),
    id: "",
    type: "",
    className: "",
    title: "",
    tabIndex: 0,
    hidden: false,
    disabled: false,
    get textContent() {
      if (children.length === 0) return ownText
      return children.map((child: any) => child.textContent ?? "").join("")
    },
    set textContent(value: string) {
      children.length = 0
      ownText = String(value ?? "")
    },
    innerHTML: "",
    dataset,
    style,
    children,
    isConnected: true,
    get firstElementChild() {
      return children[0] ?? null
    },
    hasAttribute(k: string) {
      return k in attrs
    },
    setAttribute(k: string, v: string) {
      attrs[k] = v
    },
    getAttribute(k: string) {
      return attrs[k] ?? null
    },
    removeAttribute(k: string) {
      delete attrs[k]
    },
    appendChild(child: any) {
      child.parentElement = el
      children.push(child)
      return child
    },
    remove() {
      el.isConnected = false
      if (!el.parentElement) return
      const idx = el.parentElement.children.indexOf(el)
      if (idx >= 0) el.parentElement.children.splice(idx, 1)
    },
    getBoundingClientRect() {
      return { left: 100, top: 80, right: 1100, bottom: 780, width: 1000, height: 700 }
    },
    querySelector(sel: string) {
      const all = el.querySelectorAll(sel)
      return all[0] ?? null
    },
    querySelectorAll(sel: string) {
      const matches: any[] = []
      const visit = (node: any) => {
        for (const child of node.children ?? []) {
          const classes = String(child.className).split(/\s+/).filter(Boolean)
          if (
            (sel === "svg" && child.tagName === "SVG") ||
            (sel.startsWith(".") && classes.includes(sel.slice(1))) ||
            (sel.startsWith("[") &&
              sel.endsWith("]") &&
              (() => {
                const eqIdx = sel.indexOf("=")
                if (eqIdx === -1) return child.hasAttribute(sel.slice(1, -1))
                const attrName = sel.slice(1, eqIdx)
                const attrVal = sel.slice(eqIdx + 1, -1).replace(/^['"]|['"]$/g, "")
                return child.getAttribute(attrName) === attrVal
              })())
          ) {
            matches.push(child)
          }
          visit(child)
        }
      }
      visit(el)
      return matches
    },
    addEventListener(type: string, fn: (e: any) => void) {
      const list = listeners.get(type) ?? []
      list.push(fn)
      listeners.set(type, list)
    },
    removeEventListener(type: string, fn: (e: any) => void) {
      const list = listeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
    trigger(type: string, event: any = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event)
    },
    focus() {
      ;(globalThis.document as any).activeElement = el
    },
  }
  return el
}

test.describe("Clean-room OSS Mermaid inline card & interactive modal viewer", () => {
  test("detectMermaidDiagramType skips frontmatter, init directives, and comments cleanly", () => {
    expect(detectMermaidDiagramType("")).toEqual({ key: "mermaid", label: "Mermaid" })
    expect(
      detectMermaidDiagramType(
        "---\ntitle: Auth Pipeline\n---\n%% comment\n%%{init: {'theme': 'base'}}%%\nsequenceDiagram\n  A->>B: Hi"
      )
    ).toEqual({ key: "sequence", label: "Sequence" })
    expect(
      detectMermaidDiagramType(
        "%%{\n  init: {\n    'flowchart': { 'curve': 'linear' }\n  }\n}%%\nflowchart TD\n  A --> B"
      )
    ).toEqual({ key: "flowchart", label: "Flowchart" })
    expect(detectMermaidDiagramType("erDiagram\n  USER ||--o{ ORDER : places")).toEqual({
      key: "er",
      label: "ER Diagram",
    })
    expect(detectMermaidDiagramType("stateDiagram-v2\n  [*] --> Idle")).toEqual({
      key: "state",
      label: "State",
    })
    expect(detectMermaidDiagramType("unknownCustomSyntax\n  A -> B")).toEqual({
      key: "mermaid",
      label: "Mermaid",
    })
    expect(buildMermaidDownloadFilename("gitGraph\n  commit", "svg")).toBe("mermaid-gitgraph.svg")
    expect(buildMermaidDownloadFilename("gantt\n  title Plan", "png")).toBe("mermaid-gantt.png")
  })

  test("computeFitScale and panZoom controller handle wide, tall, tiny, and invalid dimensions safely", () => {
    // Wide 1675x737 diagram in 1000x700 stage fits within available width
    const wideFit = computeFitScale({
      stageWidth: 1000,
      stageHeight: 700,
      contentWidth: 1675,
      contentHeight: 737,
    })
    expect(wideFit).toBeGreaterThanOrEqual(MIN_MERMAID_ZOOM)
    expect(wideFit).toBeLessThan(0.6)

    // Tall 846x1216 diagram in 1000x700 stage fits within available height
    const tallFit = computeFitScale({
      stageWidth: 1000,
      stageHeight: 700,
      contentWidth: 846,
      contentHeight: 1216,
    })
    expect(tallFit).toBeGreaterThanOrEqual(MIN_MERMAID_ZOOM)
    expect(tallFit).toBeLessThan(0.55)

    // Small diagram caps at maxInitialScale (1.25)
    expect(
      computeFitScale({
        stageWidth: 1000,
        stageHeight: 700,
        contentWidth: 200,
        contentHeight: 100,
      })
    ).toBe(1.25)

    // Invalid / zero dimensions fail safe to 1
    expect(
      computeFitScale({
        stageWidth: 0,
        stageHeight: 700,
        contentWidth: 400,
        contentHeight: 200,
      })
    ).toBe(1)
    expect(
      computeFitScale({
        stageWidth: Number.NaN,
        stageHeight: 700,
        contentWidth: 400,
        contentHeight: 200,
      })
    ).toBe(1)

    const stage = createMockDomNode("div")
    const canvas = createMockDomNode("div")
    const panZoom = attachInteractiveDiagramPanZoom({
      stage,
      canvas,
      computeFitState: () => ({ scale: 0.75, panX: 0, panY: 0 }),
    })

    panZoom.fit(false)
    expect(panZoom.getState()).toEqual({ scale: 0.75, panX: 0, panY: 0 })

    panZoom.panBy(60, -40, true)
    expect(panZoom.getState()).toEqual({ scale: 0.75, panX: 60, panY: -40 })

    panZoom.zoomByFactor(2, 0, 0, true)
    expect(panZoom.getState().scale).toBe(1.5)

    // Clamp at MAX_MERMAID_ZOOM and MIN_MERMAID_ZOOM
    panZoom.setScale(999, false)
    expect(panZoom.getState()).toEqual({ scale: MAX_MERMAID_ZOOM, panX: 0, panY: 0 })
    panZoom.setScale(0.001, false)
    expect(panZoom.getState()).toEqual({ scale: MIN_MERMAID_ZOOM, panX: 0, panY: 0 })

    panZoom.reset()
    expect(panZoom.getState()).toEqual({ scale: 1, panX: 0, panY: 0 })

    // Pointer capture exceptions & lostpointercapture never leave data-panning stuck
    stage.setPointerCapture = () => {
      throw new Error("NotFoundError")
    }
    stage.releasePointerCapture = () => {
      throw new Error("NotFoundError")
    }
    stage.trigger("pointerdown", { pointerId: 7, button: 0, clientX: 50, clientY: 50 })
    expect(stage.getAttribute("data-panning")).toBe("true")
    stage.trigger("lostpointercapture", { pointerId: 7 })
    expect(stage.getAttribute("data-panning")).toBeNull()
    panZoom.destroy()
  })

  test("prepareStandaloneMermaidSvg sanitizes XSS payloads, replaces percentage width, self-closes foreignObject void tags, and enforces PNG Fail-Closed budgets", () => {
    const clean = prepareStandaloneMermaidSvg(
      '<svg width="100%" viewBox="0 0 640.4 320.2"><foreignObject width="200" height="60"><div><p>Line 1<br>Line 2</p></div></foreignObject><rect width="100" height="50"/></svg>'
    )
    expect(clean).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(clean).toContain('width="641"')
    expect(clean).toContain('height="321"')
    expect(clean).not.toContain('width="100%"')
    expect(clean).toContain("<br />")
    expect(clean).not.toContain("<br>")

    // Fail-Closed on XSS payloads
    expect(prepareStandaloneMermaidSvg('<svg><script>alert(1)</script></svg>')).toBe("")
    expect(prepareStandaloneMermaidSvg('<svg onload="alert(1)"></svg>')).toBe("")
    expect(prepareStandaloneMermaidSvg("")).toBe("")

    // Fail-Closed canvas size bounds
    expect(computeSafeExportCanvasSize(0, 100)).toBeNull()
    expect(computeSafeExportCanvasSize(-50, 100)).toBeNull()
    expect(computeSafeExportCanvasSize(Number.NaN, 100)).toBeNull()

    const cappedHuge = computeSafeExportCanvasSize(20000, 12000, 2)
    expect(cappedHuge).not.toBeNull()
    expect(cappedHuge!.width).toBeLessThanOrEqual(MAX_MERMAID_EXPORT_DIMENSION_PX)
    expect(cappedHuge!.height).toBeLessThanOrEqual(MAX_MERMAID_EXPORT_DIMENSION_PX)
    expect(cappedHuge!.width * cappedHuge!.height).toBeLessThanOrEqual(MAX_MERMAID_EXPORT_PIXELS)
  })

  test("handleZoomShortcutKey handles zoom, fit (0/f), actual size (1), and arrow pan keys with Shift boost", () => {
    const events: string[] = []
    const makeEvt = (key: string, extra: Record<string, unknown> = {}) =>
      ({
        key,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        preventDefault() {},
        ...extra,
      }) as unknown as KeyboardEvent

    const handlers = {
      onZoomIn: () => events.push("in"),
      onZoomOut: () => events.push("out"),
      onZoomReset: () => events.push("fit"),
      onActualSize: () => events.push("100%"),
      onPan: (dx: number, dy: number) => events.push(`pan:${dx},${dy}`),
    }

    expect(handleZoomShortcutKey(makeEvt("+"), handlers)).toBe(true)
    expect(handleZoomShortcutKey(makeEvt("-"), handlers)).toBe(true)
    expect(handleZoomShortcutKey(makeEvt("0"), handlers)).toBe(true)
    expect(handleZoomShortcutKey(makeEvt("f"), handlers)).toBe(true)
    expect(handleZoomShortcutKey(makeEvt("1"), handlers)).toBe(true)
    expect(handleZoomShortcutKey(makeEvt("ArrowUp"), handlers)).toBe(true)
    expect(handleZoomShortcutKey(makeEvt("ArrowRight", { shiftKey: true }), handlers)).toBe(true)
    expect(handleZoomShortcutKey(makeEvt("+", { ctrlKey: true }), handlers)).toBe(false)

    expect(events).toEqual(["in", "out", "fit", "fit", "100%", "pan:0,64", "pan:-160,0"])
  })

  test("openMermaidOverlay renders OSS header tabs, zoom HUD, directional pan compass, source view, and native dialog CSS", () => {
    const css = buildMermaidOverlayCss()
    expect(css).toContain("dialog.aq-mermaid-dialog:modal")
    expect(css).toContain("overscroll-behavior: contain;")
    expect(css).toContain("dialog.aq-mermaid-dialog::backdrop")
    expect(css).toContain(".aq-mermaid-pan-pad")
    expect(css).toContain(".aq-mermaid-zoom-hud")
    expect(css).toContain("@media (max-width: 1100px)")

    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document")
    const htmlEl = createMockDomNode("html")
    htmlEl.lang = "en"
    const headEl = createMockDomNode("head")
    const bodyEl = createMockDomNode("body")
    const docListeners = new Map<string, Array<(e: any) => void>>()

    Object.defineProperty(globalThis, "document", {
      configurable: true,
      writable: true,
      value: {
        activeElement: null,
        head: headEl,
        body: bodyEl,
        documentElement: htmlEl,
        fullscreenEnabled: false,
        getElementById(id: string) {
          return headEl.children.find((c: any) => c.id === id) ?? null
        },
        createElement: (tag: string) => createMockDomNode(tag),
        addEventListener(type: string, fn: (e: any) => void) {
          const list = docListeners.get(type) ?? []
          list.push(fn)
          docListeners.set(type, list)
        },
        removeEventListener(type: string, fn: (e: any) => void) {
          const list = docListeners.get(type)
          if (!list) return
          const idx = list.indexOf(fn)
          if (idx >= 0) list.splice(idx, 1)
        },
      },
    })

    try {
      const cleanup = openMermaidOverlay(
        '<svg viewBox="0 0 1200 600"><rect width="1200" height="600"/></svg>',
        null,
        "sequenceDiagram\n  Client->>Server: GET /api"
      )
      expect(typeof cleanup).toBe("function")

      const overlay = bodyEl.querySelector('[data-aq-mermaid-overlay="true"]')
      expect(overlay).not.toBeNull()
      expect(overlay.getAttribute("data-mermaid-type")).toBe("sequence")

      // Mode tabs wire WAI-ARIA tabpanel relationships and switch cleanly between Diagram canvas and Source view
      const stage = overlay.querySelector(".aq-mermaid-modal-stage")
      const sourceView = overlay.querySelector(".aq-mermaid-source-view")
      const codeTab = overlay.querySelector('[data-mermaid-mode="code"]')
      const diagramTab = overlay.querySelector('[data-mermaid-mode="diagram"]')
      expect(stage.getAttribute("role")).toBe("tabpanel")
      expect(sourceView.getAttribute("role")).toBe("tabpanel")
      expect(diagramTab.getAttribute("aria-controls")).toBe(stage.id)
      expect(codeTab.getAttribute("aria-controls")).toBe(sourceView.id)
      expect(stage.getAttribute("aria-labelledby")).toBe(diagramTab.id)
      expect(sourceView.getAttribute("aria-labelledby")).toBe(codeTab.id)
      expect(stage.hidden).toBe(false)
      expect(sourceView.hidden).toBe(true)

      codeTab.trigger("click")
      expect(stage.hidden).toBe(true)
      expect(sourceView.hidden).toBe(false)
      expect(codeTab.getAttribute("aria-selected")).toBe("true")
      expect(diagramTab.getAttribute("aria-selected")).toBe("false")

      diagramTab.trigger("click")
      expect(stage.hidden).toBe(false)
      expect(sourceView.hidden).toBe(true)

      // Zoom HUD & directional pan compass are mounted inside stage, and Zoom HUD supports roving arrow focus
      const zoomHud = overlay.querySelector(".aq-mermaid-zoom-hud")
      expect(zoomHud).not.toBeNull()
      const hudButtons = zoomHud.children.filter((c: any) => c.tagName === "BUTTON")
      hudButtons[0].focus()
      zoomHud.trigger("keydown", { key: "ArrowRight", preventDefault() {} })
      expect((globalThis.document as any).activeElement).toBe(hudButtons[1])

      expect(overlay.querySelector(".aq-mermaid-pan-pad")).not.toBeNull()
      expect(overlay.querySelector(".aq-mermaid-pan-up")).not.toBeNull()
      expect(overlay.querySelector(".aq-mermaid-pan-down")).not.toBeNull()
      expect(overlay.querySelector(".aq-mermaid-pan-left")).not.toBeNull()
      expect(overlay.querySelector(".aq-mermaid-pan-right")).not.toBeNull()
      expect(overlay.querySelector(".aq-mermaid-pan-center")).not.toBeNull()

      // Fallback backdrop light-dismiss ignores right-click (button !== 0) and only closes on primary outside click
      overlay.trigger("pointerdown", { button: 2, clientX: 5, clientY: 5 })
      overlay.trigger("pointerup", { button: 2, clientX: 5, clientY: 5 })
      expect(bodyEl.querySelector('[data-aq-mermaid-overlay="true"]')).not.toBeNull()

      // Compass click pans canvas transform
      const canvas = overlay.querySelector(".aq-mermaid-modal-canvas")
      const beforeTransform = canvas.style.transform
      overlay.querySelector(".aq-mermaid-pan-right").trigger("click")
      expect(canvas.style.transform).not.toBe(beforeTransform)

      // Source lines are syntax-highlighted safely via textContent (no XSS injection)
      const lines = sourceView.querySelectorAll(".aq-mermaid-source-line")
      expect(lines).toHaveLength(2)
      expect(lines[0].textContent).toBe("sequenceDiagram")
      expect(lines[1].textContent).toBe("  Client->>Server: GET /api")
      expect(sourceView.querySelector(".aq-mmd-tok-keyword")?.textContent).toBe("sequenceDiagram")
      expect(sourceView.querySelector(".aq-mmd-tok-arrow")?.textContent).toBe("->>")

      // Interactive minimap, Copy PNG button, and minimap toggle are mounted
      const minimap = overlay.querySelector(".aq-mermaid-minimap")
      expect(minimap).not.toBeNull()
      expect(minimap.hidden).toBe(false)
      expect(overlay.querySelector(".aq-mermaid-copy-png-btn")).not.toBeNull()
      const minimapToggle = overlay.querySelector(".aq-mermaid-minimap-toggle")
      expect(minimapToggle).not.toBeNull()
      expect(minimapToggle.getAttribute("aria-pressed")).toBe("true")
      minimapToggle.trigger("click")
      expect(minimap.hidden).toBe(true)
      expect(minimapToggle.getAttribute("aria-pressed")).toBe("false")
      minimapToggle.trigger("click")
      expect(minimap.hidden).toBe(false)

      // Minimap click navigates canvas transform
      const minimapCanvas = overlay.querySelector(".aq-mermaid-minimap-canvas")
      const transformBeforeMinimap = canvas.style.transform
      minimapCanvas.trigger("pointerdown", {
        pointerId: 3,
        button: 0,
        clientX: 140,
        clientY: 110,
      })
      minimapCanvas.trigger("pointerup", { pointerId: 3, button: 0 })
      expect(canvas.style.transform).not.toBe(transformBeforeMinimap)

      // Code tab wrap toggle switches data-wrap attribute
      const sourcePre = sourceView.querySelector(".aq-mermaid-source-pre")
      const wrapBtn = sourceView.querySelector(".aq-mermaid-source-wrap-btn")
      expect(sourcePre.getAttribute("data-wrap")).toBe("false")
      wrapBtn.trigger("click")
      expect(sourcePre.getAttribute("data-wrap")).toBe("true")
      expect(wrapBtn.getAttribute("aria-pressed")).toBe("true")

      cleanup?.()
      expect(bodyEl.querySelector('[data-aq-mermaid-overlay="true"]')).toBeNull()
    } finally {
      if (prevDoc) {
        Object.defineProperty(globalThis, "document", prevDoc)
      } else {
        delete (globalThis as Record<string, unknown>).document
      }
    }
  })

  test("renderMermaidBlockHtml emits toolbar, diagram badge, and non-nested accessible stage for prerendered diagrams", async () => {
    // 1. Uncached block falls back cleanly to pending <pre><code>
    const uncachedHtml = renderMermaidBlockHtml("flowchart LR\n  UnlikelyCacheNode987654 --> B")
    expect(uncachedHtml).toContain('data-mermaid-rendered="pending"')
    expect(uncachedHtml).toContain('class="language-mermaid"')

    // 2. Real cached diagram from content/posts emits prerendered SVG + inline toolbar without nested-interactive outer button
    const postsDir = path.resolve(__dirname, "../../content/posts")
    const files = fs.readdirSync(postsDir).filter((f) => f.endsWith(".md"))
    let sampleMermaidSource = ""
    for (const f of files) {
      const text = fs.readFileSync(path.join(postsDir, f), "utf8")
      const match = /```mermaid\s*\n([\s\S]*?)\n```/.exec(text)
      if (match?.[1]?.trim()) {
        sampleMermaidSource = match[1].trim()
        break
      }
    }
    expect(sampleMermaidSource.length).toBeGreaterThan(0)

    const prerenderedHtml = renderMermaidBlockHtml(sampleMermaidSource)
    expect(prerenderedHtml).toContain('data-mermaid-prerendered="true"')
    expect(prerenderedHtml).toContain('data-mermaid-expandable="true"')
    expect(prerenderedHtml).toContain('class="aq-mermaid-badge"')
    expect(prerenderedHtml).toContain('class="aq-mermaid-controls"')
    expect(prerenderedHtml).toContain("aq-mermaid-download-btn")
    expect(prerenderedHtml).toContain("aq-mermaid-copy-btn")
    expect(prerenderedHtml).toContain("aq-mermaid-expand-btn")
    expect(prerenderedHtml).toContain('class="aq-mermaid-inline-zoom"')
    expect(prerenderedHtml).toContain('class="aq-mermaid-inline-pan"')
    expect(prerenderedHtml).toContain('class="aq-mermaid-live aq-sr-only"')
    expect(prerenderedHtml).toContain('<div class="aq-mermaid-stage mermaid" tabindex="0" role="button"')
    // Outer container must NOT wrap buttons inside role="button" (WCAG nested-interactive)
    expect(prerenderedHtml).not.toMatch(/<div class="aq-mermaid aq-mermaid-prerendered"[^>]*role="button"/)
  })

  test("tokenizeMermaidSource highlights keywords, arrows, strings, comments, directives, and enforces size budget", () => {
    const sample = [
      "---",
      "title: Auth Flow",
      "---",
      "%%{init: {'theme': 'base'}}%%",
      "%% sequence comment",
      "sequenceDiagram",
      '  Client->>Server: "POST /login"',
      "  A -->|ok| B[200]",
      "  style A fill:#e1f0ff,stroke-width:2px",
      "  <img src=x onerror=alert(1)>",
    ].join("\n")

    const lines = tokenizeMermaidSource(sample)
    expect(lines).toHaveLength(10)
    // Exact lossless round-trip on every single line
    const originalLines = sample.split("\n")
    for (let i = 0; i < originalLines.length; i += 1) {
      expect(lines[i]!.map((t) => t.text).join("")).toBe(originalLines[i])
    }

    expect(lines[0]![0]).toEqual({ kind: "directive", text: "---" })
    expect(lines[1]!.some((t) => t.kind === "property" && t.text === "title:")).toBe(true)
    expect(lines[3]![0]?.kind).toBe("directive")
    expect(lines[4]![0]?.kind).toBe("comment")
    expect(lines[5]![0]).toEqual({ kind: "keyword", text: "sequenceDiagram" })
    expect(lines[6]!.some((t) => t.kind === "arrow" && t.text === "->>")).toBe(true)
    expect(lines[6]!.some((t) => t.kind === "string" && t.text === '"POST /login"')).toBe(true)
    expect(lines[7]!.some((t) => t.kind === "arrow" && t.text === "-->")).toBe(true)
    expect(lines[7]!.some((t) => t.kind === "string" && t.text === "|ok|")).toBe(true)
    expect(lines[7]!.some((t) => t.kind === "bracket" && t.text === "[")).toBe(true)
    expect(lines[7]!.some((t) => t.kind === "number" && t.text === "200")).toBe(true)
    expect(lines[8]!.some((t) => t.kind === "property" && t.text === "stroke-width")).toBe(true)
    expect(lines[8]!.some((t) => t.kind === "number" && t.text === "2px")).toBe(true)

    // Oversized input degrades cleanly without throwing or hanging
    const huge = Array.from({ length: MAX_MERMAID_HIGHLIGHT_LINES + 5 }, () => "A --> B").join("\n")
    const hugeTokens = tokenizeMermaidSource(huge)
    expect(hugeTokens).toHaveLength(MAX_MERMAID_HIGHLIGHT_LINES + 5)
    expect(hugeTokens[0]).toEqual([{ kind: "plain", text: "A --> B" }])
  })

  test("inline Mermaid pan-zoom HUD zooms, pans, resets, preserves page scroll, and suppresses click after drag", () => {
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document")
    const htmlEl = createMockDomNode("html")
    htmlEl.lang = "en"
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      writable: true,
      value: {
        activeElement: null,
        documentElement: htmlEl,
        createElement: (tag: string) => createMockDomNode(tag),
      },
    })

    try {
      const diagram = createMockDomNode("div")
      diagram.className = "aq-mermaid"
      const stage = createMockDomNode("div")
      stage.className = "aq-mermaid-stage"
      const svg = createMockDomNode("svg")
      stage.appendChild(svg)
      diagram.appendChild(stage)

      mountInlineMermaidHudDom(diagram, resolveOverlayTranslations())
      const destroy = attachInlineMermaidPanZoom(diagram)

      const readout = diagram.querySelector(".aq-mermaid-inline-zoom-readout")
      const zoomIn = diagram.querySelector(".aq-mermaid-inline-zoom-in")
      const zoomOut = diagram.querySelector(".aq-mermaid-inline-zoom-out")
      const panRight = diagram.querySelector(".aq-mermaid-inline-pan-right")
      const resetBtn = diagram.querySelector(".aq-mermaid-inline-reset")

      expect(readout.textContent).toBe("100%")
      expect(diagram.getAttribute("data-mermaid-inline-transformed")).toBeNull()

      zoomIn.trigger("click", { stopPropagation() {} })
      expect(readout.textContent).toBe("125%")
      expect(diagram.getAttribute("data-mermaid-inline-transformed")).toBe("true")

      // Normal wheel without ctrl/meta must NOT hijack vertical page scroll
      let wheelPrevented = false
      stage.trigger("wheel", {
        deltaY: -120,
        ctrlKey: false,
        metaKey: false,
        preventDefault() {
          wheelPrevented = true
        },
      })
      expect(wheelPrevented).toBe(false)
      expect(readout.textContent).toBe("125%")

      // Ctrl+wheel zooms inline diagram
      stage.trigger("wheel", {
        deltaY: -100,
        ctrlKey: true,
        metaKey: false,
        clientX: 600,
        clientY: 430,
        preventDefault() {
          wheelPrevented = true
        },
      })
      expect(wheelPrevented).toBe(true)
      expect(readout.textContent).not.toBe("125%")

      // Compass pan shifts SVG transform and reset restores 100%
      panRight.trigger("click", { stopPropagation() {} })
      expect(svg.style.transform).toContain("translate3d(")
      resetBtn.trigger("click", { stopPropagation() {} })
      expect(readout.textContent).toBe("100%")
      expect(diagram.getAttribute("data-mermaid-inline-transformed")).toBeNull()

      // Clamps to inline min/max bounds
      for (let i = 0; i < 12; i += 1) zoomOut.trigger("click", { stopPropagation() {} })
      expect(readout.textContent).toBe(`${Math.round(INLINE_MERMAID_MIN_ZOOM * 100)}%`)
      expect(zoomOut.disabled).toBe(true)
      for (let i = 0; i < 20; i += 1) zoomIn.trigger("click", { stopPropagation() {} })
      expect(readout.textContent).toBe(`${Math.round(INLINE_MERMAID_MAX_ZOOM * 100)}%`)
      expect(zoomIn.disabled).toBe(true)

      // Drag > 5px marks recently dragged so trailing click won't open modal
      stage.trigger("pointerdown", { pointerId: 1, button: 0, clientX: 200, clientY: 200 })
      stage.trigger("pointermove", { pointerId: 1, clientX: 240, clientY: 220 })
      stage.trigger("pointerup", { pointerId: 1, clientX: 240, clientY: 220 })
      expect(wasInlineMermaidRecentlyDragged(diagram)).toBe(true)

      destroy()
      expect(diagram.getAttribute("data-mermaid-inline-transformed")).toBeNull()
    } finally {
      if (prevDoc) {
        Object.defineProperty(globalThis, "document", prevDoc)
      } else {
        delete (globalThis as Record<string, unknown>).document
      }
    }
  })

  test("Space+drag pan mode, middle-mouse pan, minimap projection math, and ClipboardItem PNG guard work accurately", async () => {
    // 1. Minimap projection and inverse navigation math
    const proj = computeMinimapProjection({
      minimapWidth: 168,
      minimapHeight: 108,
      stageWidth: 1000,
      stageHeight: 700,
      contentWidth: 1200,
      contentHeight: 600,
      state: { scale: 2, panX: 0, panY: 0 },
    })
    expect(proj).not.toBeNull()
    expect(proj!.width).toBeGreaterThan(10)
    expect(proj!.height).toBeGreaterThan(10)
    // Center click maps back to (0, 0) pan
    expect(
      minimapPointToPan({
        minimapX: 84,
        minimapY: 54,
        minimapWidth: 168,
        minimapHeight: 108,
        contentWidth: 1200,
        contentHeight: 600,
        scale: 2,
      })
    ).toEqual({ panX: 0, panY: 0 })
    // Clicking right of center produces negative panX (shifts diagram left to center clicked area)
    const rightClickPan = minimapPointToPan({
      minimapX: 130,
      minimapY: 54,
      minimapWidth: 168,
      minimapHeight: 108,
      contentWidth: 1200,
      contentHeight: 600,
      scale: 2,
    })
    expect(rightClickPan!.panX).toBeLessThan(0)
    // Invalid dimensions return null fail-closed
    expect(
      computeMinimapProjection({
        minimapWidth: 0,
        minimapHeight: 108,
        stageWidth: 1000,
        stageHeight: 700,
        contentWidth: 1200,
        contentHeight: 600,
        state: { scale: 1, panX: 0, panY: 0 },
      })
    ).toBeNull()

    // 2. Space+drag & middle-mouse pan + M shortcut
    const stage = createMockDomNode("div")
    const canvas = createMockDomNode("div")
    const keyTarget = createMockDomNode("div")
    const panZoom = attachInteractiveDiagramPanZoom({
      stage,
      canvas,
      enableSpacePan: true,
      spacePanTarget: keyTarget,
    })
    expect(panZoom.isSpacePanActive()).toBe(false)
    keyTarget.trigger("keydown", { code: "Space", key: " ", preventDefault() {} })
    expect(panZoom.isSpacePanActive()).toBe(true)
    expect(stage.getAttribute("data-space-pan")).toBe("true")

    stage.trigger("pointerdown", { pointerId: 2, button: 1, clientX: 100, clientY: 100 })
    stage.trigger("pointermove", { pointerId: 2, clientX: 150, clientY: 130 })
    stage.trigger("pointerup", { pointerId: 2 })
    expect(panZoom.getState()).toEqual({ scale: 1, panX: 50, panY: 30 })

    keyTarget.trigger("keyup", { code: "Space", key: " " })
    expect(panZoom.isSpacePanActive()).toBe(false)
    expect(stage.getAttribute("data-space-pan")).toBeNull()
    panZoom.destroy()

    let minimapToggled = 0
    expect(
      handleZoomShortcutKey(
        {
          key: "m",
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          preventDefault() {},
        } as unknown as KeyboardEvent,
        {
          onZoomIn() {},
          onZoomOut() {},
          onZoomReset() {},
          onToggleMinimap() {
            minimapToggled += 1
          },
        }
      )
    ).toBe(true)
    expect(minimapToggled).toBe(1)

    // 3. ClipboardItem PNG copy fails closed cleanly in Node without browser ClipboardItem
    expect(canCopyPngToClipboard()).toBe(false)
    expect(await copyMermaidPngToClipboard('<svg viewBox="0 0 100 100"></svg>')).toBe(false)
  })
})
