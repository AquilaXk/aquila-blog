/**
 * Standalone SVG & high-DPI PNG exporter for Mermaid diagrams.
 */
import {
  MERMAID_HOISTED_STYLE_ATTR,
  extractMermaidStyleId,
  injectMermaidStyleIntoSvg,
} from "@shared/utils"
import { sanitizeMermaidSvg } from "src/libs/markdown/sanitizeMermaidSvg"
import { parseSvgViewBoxNumbers } from "./mermaidOverlayControls"

// 임의·조정 가능 값: PNG 내보내기 캔버스 메모리 보호 상한(브라우저 최대 텍스처 한도 내 Fail-Closed)
export const MAX_MERMAID_EXPORT_DIMENSION_PX = 8192
export const MAX_MERMAID_EXPORT_PIXELS = 33_554_432
// 임의·조정 가능 값: 고해상도 PNG 내보내기 기본 배율 및 ObjectURL 해제 유예(ms)
const DEFAULT_EXPORT_PIXEL_RATIO = 2
const OBJECT_URL_REVOKE_DELAY_MS = 1000
const SVG_ROOT_OPEN_TAG_RE = /<svg\b([^>]*)>/i
const VIEWBOX_ATTR_RE = /\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const WIDTH_ATTR_RE = /\bwidth\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const HEIGHT_ATTR_RE = /\bheight\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const VOID_HTML_TAG_RE = /<(br|hr|wbr)(\s[^<>]*?)?>/gi
const DANGEROUS_HOISTED_CSS_RE =
  /(?:javascript|vbscript)\s*:|data\s*:|expression\s*\(|@import\b|behavior\s*:|-moz-binding\s*:/i

export type PrepareStandaloneMermaidSvgOptions = {
  hoistedStyles?: ReadonlyMap<string, string> | Readonly<Record<string, string>>
}

const isSafeHoistedMermaidCss = (css: string): boolean => {
  const trimmed = css.trim()
  return Boolean(trimmed) && !trimmed.includes("<") && !DANGEROUS_HOISTED_CSS_RE.test(trimmed)
}

const resolveHoistedMermaidCss = (
  styleId: string,
  options?: PrepareStandaloneMermaidSvgOptions
): string | null => {
  if (!styleId || !/^aq-mmd-s-[a-z0-9]+$/i.test(styleId)) return null
  const provided = options?.hoistedStyles
  if (provided) {
    let candidate: string | undefined
    if (provided instanceof Map) {
      candidate = provided.get(styleId)
    } else {
      const record = provided as Readonly<Record<string, string>>
      candidate = Object.hasOwn(record, styleId) ? record[styleId] : undefined
    }
    if (typeof candidate === "string" && isSafeHoistedMermaidCss(candidate)) {
      return candidate.trim()
    }
  }
  if (typeof document !== "undefined" && typeof document.querySelector === "function") {
    const styleEl = document.querySelector(`style[${MERMAID_HOISTED_STYLE_ATTR}="${styleId}"]`)
    const text = styleEl?.textContent ?? ""
    if (text && isSafeHoistedMermaidCss(text)) {
      return text.trim()
    }
  }
  return null
}

const ensureHoistedMermaidStyleInMarkup = (
  sanitizedSvg: string,
  options?: PrepareStandaloneMermaidSvgOptions
): string => {
  const styleId = extractMermaidStyleId(sanitizedSvg)
  if (!styleId) return sanitizedSvg
  if (/<style\b/i.test(sanitizedSvg) && sanitizedSvg.includes(`.${styleId}`)) {
    return sanitizedSvg
  }
  const hoistedCss = resolveHoistedMermaidCss(styleId, options)
  if (!hoistedCss) return sanitizedSvg
  return injectMermaidStyleIntoSvg(sanitizedSvg, hoistedCss)
}

const normalizeXmlVoidTags = (markup: string): string =>
  markup.replace(VOID_HTML_TAG_RE, (full, tag: string, attrs = "") => {
    const trimmedAttrs = attrs.trimEnd()
    if (trimmedAttrs.endsWith("/")) return full
    return `<${tag}${trimmedAttrs} />`
  })

const parsePositivePixelAttr = (raw: string): number => {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.endsWith("%")) return Number.NaN
  const numeric = Number.parseFloat(trimmed.endsWith("px") ? trimmed.slice(0, -2) : trimmed)
  return Number.isFinite(numeric) && numeric > 0 ? numeric : Number.NaN
}

const serializeSanitizedSvgToXml = (sanitized: string): string | null => {
  if (
    typeof document === "undefined" ||
    typeof XMLSerializer === "undefined" ||
    typeof document.createElement !== "function"
  ) {
    return null
  }
  const template = document.createElement("template")
  if (!template || !("content" in template) || !template.content) return null
  template.innerHTML = sanitized
  const svgEl = template.content.querySelector?.("svg")
  if (!svgEl) return null

  svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  if (sanitized.includes("xlink:") && !svgEl.getAttribute("xmlns:xlink")) {
    svgEl.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink")
  }

  const vb = parseSvgViewBoxNumbers(svgEl.getAttribute("viewBox") || "")
  if (vb && vb[2] > 0 && vb[3] > 0) {
    const vbWidth = Math.ceil(vb[2])
    const vbHeight = Math.ceil(vb[3])
    svgEl.setAttribute("width", String(vbWidth))
    svgEl.setAttribute("height", String(vbHeight))
    if (svgEl.style) {
      svgEl.style.width = ""
      svgEl.style.height = ""
      svgEl.style.maxWidth = ""
      svgEl.style.maxHeight = ""
      svgEl.style.transform = ""
      svgEl.style.transformOrigin = ""
      svgEl.style.transition = ""
    }
  }

  return new XMLSerializer().serializeToString(svgEl)
}

export const prepareStandaloneMermaidSvg = (
  rawSvg: string,
  options?: PrepareStandaloneMermaidSvgOptions
): string => {
  const sanitizedBase = sanitizeMermaidSvg(rawSvg).trim()
  if (!sanitizedBase) return ""
  const sanitized = ensureHoistedMermaidStyleInMarkup(sanitizedBase, options)

  const serializedXml = serializeSanitizedSvgToXml(sanitized)
  if (serializedXml) return serializedXml

  const match = SVG_ROOT_OPEN_TAG_RE.exec(sanitized)
  if (!match) return ""

  const attrs = match[1] ?? ""
  let nextAttrs = attrs
  if (!/\bxmlns\s*=/i.test(nextAttrs)) {
    nextAttrs += ' xmlns="http://www.w3.org/2000/svg"'
  }
  if (sanitized.includes("xlink:") && !/\bxmlns:xlink\s*=/i.test(nextAttrs)) {
    nextAttrs += ' xmlns:xlink="http://www.w3.org/1999/xlink"'
  }

  const viewBoxMatch = VIEWBOX_ATTR_RE.exec(nextAttrs)
  const viewBoxRaw = viewBoxMatch?.[1] ?? viewBoxMatch?.[2] ?? ""
  const vb = parseSvgViewBoxNumbers(viewBoxRaw)
  if (vb && vb[2] > 0 && vb[3] > 0) {
    const vbWidth = Math.ceil(vb[2])
    const vbHeight = Math.ceil(vb[3])
    if (WIDTH_ATTR_RE.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(WIDTH_ATTR_RE, `width="${vbWidth}"`)
    } else {
      nextAttrs += ` width="${vbWidth}"`
    }
    if (HEIGHT_ATTR_RE.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(HEIGHT_ATTR_RE, `height="${vbHeight}"`)
    } else {
      nextAttrs += ` height="${vbHeight}"`
    }
  }

  const rebuilt = `${sanitized.slice(0, match.index)}<svg${nextAttrs}>${sanitized.slice(match.index + match[0].length)}`
  return normalizeXmlVoidTags(rebuilt)
}

export const computeSafeExportCanvasSize = (
  rawWidth: number,
  rawHeight: number,
  pixelRatio = DEFAULT_EXPORT_PIXEL_RATIO
): { width: number; height: number; scale: number } | null => {
  if (!Number.isFinite(rawWidth) || !Number.isFinite(rawHeight) || rawWidth <= 0 || rawHeight <= 0) {
    return null
  }
  const safeRatio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? Math.min(pixelRatio, 4) : 1
  let scale = safeRatio
  const maxDim = Math.max(rawWidth, rawHeight)
  if (maxDim * scale > MAX_MERMAID_EXPORT_DIMENSION_PX) {
    scale = Math.min(scale, MAX_MERMAID_EXPORT_DIMENSION_PX / maxDim)
  }
  const totalPixels = rawWidth * rawHeight * scale * scale
  if (totalPixels > MAX_MERMAID_EXPORT_PIXELS) {
    scale = Math.min(scale, Math.sqrt(MAX_MERMAID_EXPORT_PIXELS / (rawWidth * rawHeight)))
  }
  const width = Math.max(1, Math.round(rawWidth * scale))
  const height = Math.max(1, Math.round(rawHeight * scale))
  if (width > MAX_MERMAID_EXPORT_DIMENSION_PX || height > MAX_MERMAID_EXPORT_DIMENSION_PX) {
    return null
  }
  if (width * height > MAX_MERMAID_EXPORT_PIXELS) {
    return null
  }
  return { width, height, scale }
}

const triggerBlobDownload = (blob: Blob, filename: string): boolean => {
  if (
    typeof document === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return false
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.rel = "noopener"
  link.style.display = "none"
  document.body?.appendChild?.(link)
  link.click?.()
  link.remove?.()
  setTimeout(() => {
    URL.revokeObjectURL?.(url)
  }, OBJECT_URL_REVOKE_DELAY_MS)
  return true
}

export const downloadMermaidSvg = (
  rawSvg: string,
  filename = "mermaid-diagram.svg",
  options?: PrepareStandaloneMermaidSvgOptions
): boolean => {
  const standalone = prepareStandaloneMermaidSvg(rawSvg, options)
  if (!standalone || typeof Blob === "undefined") return false
  const blob = new Blob([standalone], { type: "image/svg+xml;charset=utf-8" })
  return triggerBlobDownload(blob, filename)
}

const resolveExportBackgroundColor = (override?: string): string => {
  if (override) return override
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const cssVar = window
      .getComputedStyle?.(document.documentElement)
      ?.getPropertyValue("--aq-surface")
      ?.trim()
    if (cssVar) return cssVar
  }
  return ""
}

export type MermaidPngExportOptions = {
  backgroundColor?: string
  pixelRatio?: number
  padding?: number
  hoistedStyles?: ReadonlyMap<string, string> | Readonly<Record<string, string>>
}

export const renderMermaidSvgToPngBlob = async (
  rawSvg: string,
  options?: MermaidPngExportOptions
): Promise<Blob | null> => {
  if (typeof document === "undefined" || typeof Image === "undefined") return null
  const standalone = prepareStandaloneMermaidSvg(rawSvg, options)
  if (!standalone) return null

  const rootOpenMatch = SVG_ROOT_OPEN_TAG_RE.exec(standalone)
  const rootAttrs = rootOpenMatch?.[1] ?? ""
  const viewBoxMatch = VIEWBOX_ATTR_RE.exec(rootAttrs)
  const vb = parseSvgViewBoxNumbers(viewBoxMatch?.[1] ?? viewBoxMatch?.[2] ?? "")
  const attrWidthMatch = WIDTH_ATTR_RE.exec(rootAttrs)
  const attrHeightMatch = HEIGHT_ATTR_RE.exec(rootAttrs)
  const attrWidth = parsePositivePixelAttr(attrWidthMatch?.[1] ?? attrWidthMatch?.[2] ?? "")
  const attrHeight = parsePositivePixelAttr(attrHeightMatch?.[1] ?? attrHeightMatch?.[2] ?? "")
  const baseWidth = vb && vb[2] > 0 ? vb[2] : Number.isFinite(attrWidth) ? attrWidth : 800
  const baseHeight = vb && vb[3] > 0 ? vb[3] : Number.isFinite(attrHeight) ? attrHeight : 480
  const padding = Math.max(0, options?.padding ?? 24)
  const sized = computeSafeExportCanvasSize(
    baseWidth + padding * 2,
    baseHeight + padding * 2,
    options?.pixelRatio ?? DEFAULT_EXPORT_PIXEL_RATIO
  )
  if (!sized) return null

  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(standalone)}`

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.decoding = "async"
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error("Mermaid SVG image load failed"))
      image.src = dataUrl
    })

    const canvas = document.createElement("canvas")
    canvas.width = sized.width
    canvas.height = sized.height
    const ctx = canvas.getContext("2d")
    if (!ctx) return null

    const bgColor = resolveExportBackgroundColor(options?.backgroundColor)
    if (bgColor) {
      ctx.fillStyle = bgColor
      ctx.fillRect(0, 0, sized.width, sized.height)
    }

    const scaledPad = padding * sized.scale
    ctx.drawImage(img, scaledPad, scaledPad, baseWidth * sized.scale, baseHeight * sized.scale)

    return await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((out) => resolve(out), "image/png")
      } catch {
        resolve(null)
      }
    })
  } catch {
    return null
  }
}

export const downloadMermaidPng = async (
  rawSvg: string,
  filename = "mermaid-diagram.png",
  options?: MermaidPngExportOptions
): Promise<boolean> => {
  const blob = await renderMermaidSvgToPngBlob(rawSvg, options)
  if (!blob) return false
  return triggerBlobDownload(blob, filename)
}

export const canCopyPngToClipboard = (): boolean =>
  typeof navigator !== "undefined" &&
  typeof navigator.clipboard?.write === "function" &&
  typeof ClipboardItem === "function"

export const copyMermaidPngToClipboard = async (
  rawSvg: string,
  options?: MermaidPngExportOptions
): Promise<boolean> => {
  if (!canCopyPngToClipboard()) return false
  const blobPromise = renderMermaidSvgToPngBlob(rawSvg, options).then((blob) => {
    if (!blob) throw new Error("Mermaid PNG rasterization failed")
    return blob
  })
  // Prevent unhandled rejection if ClipboardItem construction throws synchronously
  blobPromise.catch(() => {})

  try {
    // Pass Promise<Blob> directly inside user gesture for WebKit/Safari Async Clipboard compliance
    const item = new ClipboardItem({ "image/png": blobPromise })
    await navigator.clipboard.write([item])
    return true
  } catch {
    try {
      const resolvedBlob = await blobPromise
      const item = new ClipboardItem({ "image/png": resolvedBlob })
      await navigator.clipboard.write([item])
      return true
    } catch {
      return false
    }
  }
}
