/**
 * Intentional light-only public/admin shell (PR 1275 / HIG P5-5).
 * Do not restore dark runtime or a header theme toggle — same-day merge removed it by design.
 */
import { useIsomorphicLayoutEffect } from "src/libs/react/useIsomorphicLayoutEffect"
import type { SchemeType } from "src/types"

type SetScheme = (scheme: SchemeType) => void

const LIGHT_SCHEME: SchemeType = "light"
let hasCleanedSchemeBootstrap = false

const clearSchemeBootstrapStyleOnce = () => {
  if (hasCleanedSchemeBootstrap || typeof document === "undefined") return
  hasCleanedSchemeBootstrap = true

  const root = document.documentElement
  root.dataset.aquilaScheme = LIGHT_SCHEME
  root.style.colorScheme = LIGHT_SCHEME
  root.removeAttribute("data-aquila-scheme-bootstrap")
  root.removeAttribute("data-aquila-scheme-bootstrap-source")
  root.removeAttribute("data-aquila-scheme-user")
  root.style.removeProperty("background-color")
  document.querySelector('style[data-aquila-scheme-bootstrap-style="true"]')?.remove()
}

const noopSetScheme: SetScheme = () => {
  // Clamp: requested scheme (including "dark") cannot leave light-only.
}

const LIGHT_SCHEME_TUPLE: [SchemeType, SetScheme] = [LIGHT_SCHEME, noopSetScheme]

const useScheme = (): [SchemeType, SetScheme] => {
  useIsomorphicLayoutEffect(() => {
    clearSchemeBootstrapStyleOnce()
  }, [])

  return LIGHT_SCHEME_TUPLE
}

export default useScheme
