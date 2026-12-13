import {
  useCallback,
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react"
import { acquireBodyScrollLock } from "src/libs/utils/bodyScrollLock"

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const isHiddenOrInert = (element: HTMLElement): boolean => {
  if (element.closest) {
    return Boolean(element.closest('[aria-hidden="true"],[inert]'))
  }
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    if (current.getAttribute("aria-hidden") === "true" || current.hasAttribute("inert")) {
      return true
    }
  }
  return false
}

export const canRestoreFocus = (element: HTMLElement) => {
  if (!element.isConnected) return false
  if (element.matches(":disabled") || element.getAttribute("aria-disabled") === "true") return false
  if (isHiddenOrInert(element)) return false
  return element.matches(FOCUSABLE_SELECTOR)
}

export const getFocusableElements = (container: HTMLElement | null): HTMLElement[] => {
  if (!container) return []
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hasAttribute("disabled") &&
      element.tabIndex !== -1 &&
      !isHiddenOrInert(element) &&
      (element.offsetParent !== null || element.getClientRects().length > 0)
  )
}

const restoreFocus = (element: HTMLElement | null) => {
  if (!element || !canRestoreFocus(element)) return
  element.focus({ preventScroll: true })
}

type UseModalFocusTrapOptions = {
  open: boolean
  onClose: () => void
  containerRef: RefObject<HTMLElement | null>
  initialFocusRef?: RefObject<HTMLElement | null>
  returnFocusRef?: RefObject<HTMLElement | null>
  paused?: boolean
  lockScroll?: boolean
}

const trapTabNavigation = (
  event: Pick<KeyboardEvent, "shiftKey" | "preventDefault">,
  container: HTMLElement | null
) => {
  if (!container) return
  const focusableElements = getFocusableElements(container)
  if (focusableElements.length === 0) {
    event.preventDefault()
    return
  }

  const firstElement = focusableElements[0]
  const lastElement = focusableElements[focusableElements.length - 1]
  const activeElement = document.activeElement as HTMLElement | null

  if (activeElement === container || !activeElement || !container.contains(activeElement)) {
    event.preventDefault()
    if (event.shiftKey) {
      lastElement.focus()
    } else {
      firstElement.focus()
    }
    return
  }

  if (event.shiftKey && activeElement === firstElement) {
    event.preventDefault()
    lastElement.focus()
    return
  }

  if (!event.shiftKey && activeElement === lastElement) {
    event.preventDefault()
    firstElement.focus()
  }
}

export const useModalFocusTrap = ({
  open,
  onClose,
  containerRef,
  initialFocusRef,
  returnFocusRef,
  paused = false,
  lockScroll = false,
}: UseModalFocusTrapOptions) => {
  const triggerRef = useRef<HTMLElement | null>(null)
  const pausedRef = useRef(paused)
  const onCloseRef = useRef(onClose)
  const handledTabEventsRef = useRef<WeakSet<Event> | null>(null)
  const releaseScrollLockRef = useRef<(() => void) | null>(null)
  const trapActive = open && !paused

  pausedRef.current = paused
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open || !lockScroll) {
      releaseScrollLockRef.current?.()
      releaseScrollLockRef.current = null
      return
    }
    const release = acquireBodyScrollLock()
    releaseScrollLockRef.current = release
    return () => {
      release()
      if (releaseScrollLockRef.current === release) {
        releaseScrollLockRef.current = null
      }
    }
  }, [open, lockScroll])

  useEffect(() => {
    if (!open || typeof window === "undefined") return
    const handlePopState = () => {
      releaseScrollLockRef.current?.()
      releaseScrollLockRef.current = null
      onCloseRef.current()
    }
    window.addEventListener("popstate", handlePopState)
    return () => {
      window.removeEventListener("popstate", handlePopState)
    }
  }, [open])

  useEffect(() => {
    if (!open) return

    const preferredReturn = returnFocusRef?.current
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    triggerRef.current =
      preferredReturn && preferredReturn.isConnected
        ? preferredReturn
        : active && active.isConnected
          ? active
          : preferredReturn ?? active

    const raf = window.requestAnimationFrame(() => {
      if (pausedRef.current) return
      const initialTarget =
        initialFocusRef?.current ?? getFocusableElements(containerRef.current)[0] ?? null
      initialTarget?.focus()
    })

    return () => {
      window.cancelAnimationFrame(raf)
      const trigger = triggerRef.current
      window.requestAnimationFrame(() => {
        if (pausedRef.current) return
        restoreFocus(trigger)
      })
    }
  }, [open, containerRef, initialFocusRef, returnFocusRef])

  useEffect(() => {
    if (!trapActive) return

    const handledTabEvents = new WeakSet<Event>()

    const handleCaptureKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        onCloseRef.current()
        return
      }
      if (event.key === "Tab") {
        handledTabEvents.add(event)
        trapTabNavigation(event, containerRef.current)
      }
    }

    const handleCleanup = () => {
      document.removeEventListener("keydown", handleCaptureKeyDown, true)
    }

    handledTabEventsRef.current = handledTabEvents
    document.addEventListener("keydown", handleCaptureKeyDown, true)
    return () => {
      if (handledTabEventsRef.current === handledTabEvents) {
        handledTabEventsRef.current = null
      }
      handleCleanup()
    }
  }, [trapActive, containerRef])

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (!trapActive || event.defaultPrevented || event.key !== "Tab") return
      if (handledTabEventsRef.current?.has(event.nativeEvent)) return
      trapTabNavigation(event, containerRef.current)
    },
    [containerRef, trapActive]
  )

  return { handleKeyDown }
}
