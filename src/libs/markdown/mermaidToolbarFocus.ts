/**
 * WAI-ARIA toolbar roving-tabindex focus manager with native `focusgroup` progressive enhancement.
 */

const collectAllToolbarButtons = (toolbar: HTMLElement): HTMLButtonElement[] => {
  const children = toolbar.children
  if (!children) return []
  const buttons: HTMLButtonElement[] = []
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i] as HTMLButtonElement
    if (child?.tagName === "BUTTON") {
      buttons.push(child)
    }
  }
  return buttons
}

const isToolbarButtonEnabled = (btn: HTMLButtonElement): boolean =>
  !btn.disabled && !btn.hasAttribute?.("disabled")

const collectToolbarButtons = (toolbar: HTMLElement): HTMLButtonElement[] =>
  collectAllToolbarButtons(toolbar).filter(isToolbarButtonEnabled)

const applyToolbarRovingTabIndexes = (
  toolbar: HTMLElement,
  preferred: HTMLButtonElement | null
): void => {
  const allButtons = collectAllToolbarButtons(toolbar)
  if (!allButtons.length) return
  const enabledButtons = allButtons.filter(isToolbarButtonEnabled)
  const target =
    preferred && enabledButtons.includes(preferred)
      ? preferred
      : (enabledButtons[0] ?? null)
  for (let i = 0; i < allButtons.length; i += 1) {
    const btn = allButtons[i]!
    const tabValue = btn === target ? 0 : -1
    btn.tabIndex = tabValue
    btn.setAttribute?.("tabindex", String(tabValue))
  }
}

export const syncToolbarRovingFocus = (toolbar: HTMLElement | null | undefined): void => {
  if (!toolbar) return
  if (typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype) return
  const allButtons = collectAllToolbarButtons(toolbar)
  if (!allButtons.length) return
  const currentEnabledActive =
    allButtons.find((btn) => isToolbarButtonEnabled(btn) && btn.tabIndex === 0) ?? null
  applyToolbarRovingTabIndexes(toolbar, currentEnabledActive)
}

export const installToolbarRovingFocus = (
  toolbar: HTMLElement,
  initialActive?: HTMLButtonElement | null
): (() => void) => {
  toolbar.setAttribute?.("focusgroup", "toolbar wrap")
  if (typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype) {
    return () => {}
  }

  const syncActiveButton = (active: HTMLButtonElement | null) => {
    applyToolbarRovingTabIndexes(toolbar, active)
  }

  syncActiveButton(initialActive ?? null)

  const handleKeyDown = (event: KeyboardEvent) => {
    const key = event.key
    if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "Home" && key !== "End") return
    const buttons = collectToolbarButtons(toolbar)
    if (buttons.length <= 1) return

    const activeEl = (
      typeof document !== "undefined" ? document.activeElement : null
    ) as HTMLButtonElement | null
    let currentIndex = activeEl ? buttons.indexOf(activeEl) : -1
    if (currentIndex < 0) {
      currentIndex = buttons.findIndex((btn) => btn.tabIndex === 0)
      if (currentIndex < 0) currentIndex = 0
    }

    let nextIndex = currentIndex
    if (key === "ArrowRight") nextIndex = (currentIndex + 1) % buttons.length
    else if (key === "ArrowLeft") nextIndex = (currentIndex - 1 + buttons.length) % buttons.length
    else if (key === "Home") nextIndex = 0
    else if (key === "End") nextIndex = buttons.length - 1

    event.preventDefault?.()
    const nextBtn = buttons[nextIndex]
    syncActiveButton(nextBtn)
    nextBtn.focus?.()
  }

  const handleFocusIn = (event: FocusEvent) => {
    const target = event.target as HTMLButtonElement | null
    if (!target || target.tagName !== "BUTTON") return
    const buttons = collectToolbarButtons(toolbar)
    if (buttons.includes(target)) {
      syncActiveButton(target)
    }
  }

  toolbar.addEventListener?.("keydown", handleKeyDown as EventListener)
  toolbar.addEventListener?.("focusin", handleFocusIn as EventListener)
  return () => {
    toolbar.removeEventListener?.("keydown", handleKeyDown as EventListener)
    toolbar.removeEventListener?.("focusin", handleFocusIn as EventListener)
  }
}
