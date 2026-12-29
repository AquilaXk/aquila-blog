export const FEED_SEARCH_INPUT_ID = "feed-search-input"

const MOBILE_TOPICS_SELECTOR =
  '[data-topics-mobile="true"], .mobileTags, [data-ui="feed-tag-chip-rail"]'

// 임의·조정 가능 값: 토픽 레일 포커스 하이라이트 유지 시간(ms, 실측 근거 없음).
const TOPICS_HIGHLIGHT_DURATION_MS = 1400
// 임의·조정 가능 값: 라우트 전환 후 피드 검색 입력 탐색 폴링 간격(ms, 1프레임 근사).
const FOCUS_RETRY_INTERVAL_MS = 16

let clearTopicsHighlightTimer: ReturnType<typeof setTimeout> | null = null

const getPreferredScrollBehavior = (): ScrollBehavior => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "smooth"
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
}

const isElementVisible = (el: HTMLElement | null): el is HTMLElement =>
  Boolean(el && el.offsetParent !== null)

export const focusFeedSearchInput = (): boolean => {
  if (typeof document === "undefined") return false

  const input = document.getElementById(FEED_SEARCH_INPUT_ID)
  if (!(input instanceof HTMLInputElement)) return false

  input.focus({ preventScroll: false })
  return document.activeElement === input
}

export const waitForFeedSearchInputFocus = (maxAttempts = 90): Promise<boolean> =>
  new Promise((resolve) => {
    const tryFocus = (attempt = 0) => {
      if (focusFeedSearchInput()) {
        resolve(true)
        return
      }

      if (attempt >= maxAttempts) {
        resolve(false)
        return
      }

      window.setTimeout(() => {
        tryFocus(attempt + 1)
      }, FOCUS_RETRY_INTERVAL_MS)
    }

    tryFocus()
  })

export const focusTopicsRailElement = (): boolean => {
  if (typeof document === "undefined") return false
  const topicsRoot = document.getElementById("topics")
  const desktopPanel = topicsRoot?.querySelector?.<HTMLElement>(".desktopPanel") ?? null
  const isDesktopVisible =
    isElementVisible(topicsRoot) && (!desktopPanel || isElementVisible(desktopPanel))
  const mobileRail =
    topicsRoot?.querySelector?.<HTMLElement>(MOBILE_TOPICS_SELECTOR) ??
    document.querySelector?.<HTMLElement>(MOBILE_TOPICS_SELECTOR) ??
    null
  const target = isDesktopVisible ? topicsRoot : mobileRail ?? topicsRoot
  if (!target) return false

  target.scrollIntoView?.({ behavior: getPreferredScrollBehavior(), block: "nearest" })
  const highlightTarget = topicsRoot ?? target
  highlightTarget.setAttribute?.("data-topics-highlighted", "true")
  if (clearTopicsHighlightTimer) {
    clearTimeout(clearTopicsHighlightTimer)
  }
  clearTopicsHighlightTimer = setTimeout(() => {
    highlightTarget.removeAttribute?.("data-topics-highlighted")
    clearTopicsHighlightTimer = null
  }, TOPICS_HIGHLIGHT_DURATION_MS)

  const focusScope = isDesktopVisible ? desktopPanel ?? target : target
  const firstFocusable = focusScope.querySelector?.<HTMLElement>(
    "button, a, input, [tabindex]:not([tabindex='-1'])"
  )
  ;(firstFocusable ?? target).focus?.({ preventScroll: true })
  return true
}
