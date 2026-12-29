/**
 * Intentional light-only public/admin shell (PR 1275 / HIG P5-5).
 * Do not restore dark runtime or a header theme toggle — same-day merge removed it by design.
 */
import { useQuery, useQueryClient } from "src/libs/react-query"
import { useCallback } from "react"
import { queryKey } from "src/constants/queryKey"
import { useIsomorphicLayoutEffect } from "src/libs/react/useIsomorphicLayoutEffect"
import { SchemeType } from "src/types"

type SetScheme = (scheme: SchemeType) => void

const LIGHT_SCHEME: SchemeType = "light"

const clearSchemeBootstrapStyle = () => {
  if (typeof document === "undefined") return

  const root = document.documentElement
  root.dataset.aquilaScheme = LIGHT_SCHEME
  root.style.colorScheme = LIGHT_SCHEME
  root.removeAttribute("data-aquila-scheme-bootstrap")
  root.removeAttribute("data-aquila-scheme-bootstrap-source")
  root.removeAttribute("data-aquila-scheme-user")
  root.style.removeProperty("background-color")
  document.querySelector('style[data-aquila-scheme-bootstrap-style="true"]')?.remove()
}

const useScheme = (): [SchemeType, SetScheme] => {
  const queryClient = useQueryClient()

  const { data } = useQuery<SchemeType>({
    queryKey: queryKey.scheme(),
    queryFn: () => LIGHT_SCHEME,
    enabled: false,
    staleTime: Infinity,
    initialData: LIGHT_SCHEME,
  })

  const setScheme = useCallback(
    (_scheme: SchemeType) => {
      // Clamp: requested scheme (including "dark") cannot leave light-only.
      queryClient.setQueryData(queryKey.scheme(), LIGHT_SCHEME)
      clearSchemeBootstrapStyle()
    },
    [queryClient]
  )

  useIsomorphicLayoutEffect(() => {
    queryClient.setQueryData(queryKey.scheme(), LIGHT_SCHEME)
    clearSchemeBootstrapStyle()
  }, [queryClient])

  return [data ?? LIGHT_SCHEME, setScheme]
}

export default useScheme
