import React, { ReactNode, useEffect } from "react"
import { ThemeProvider } from "./ThemeProvider"
import useScheme from "src/hooks/useScheme"
import Header from "./Header"
import Footer from "src/routes/Feed/Footer"
import styled from "@emotion/styled"
import { useRouter } from "next/router"
import { CONFIG } from "site.config"
import { useAdminProfile, type AdminProfile } from "src/hooks/useAdminProfile"
import { isNavigationCancelledError, isRequestCancelledError } from "src/libs/router"
import { isFullBleedBlogPathname, isStandaloneSurfacePathname } from "src/libs/publicSurfaceUrl"
import { LanguageProvider, useLanguage, type SiteLanguage } from "src/libs/language"
import { zIndexes } from "src/styles/zIndexes"

const INITIAL_PROPS_CANCELLED_MESSAGE = "loading initial props cancelled"
export const RootAdminProfileContext = React.createContext<AdminProfile | null>(null)

export const useRootAdminProfile = () => React.useContext(RootAdminProfileContext)

type Props = {
  children: ReactNode
  initialAdminProfile?: AdminProfile | null
  initialAdminProfileShouldRefetch?: boolean
  initialLanguage?: SiteLanguage
}

export const resolveShouldRefetchAdminProfile = ({
  shouldLoadAdminProfile,
  isAdminRoute,
  initialAdminProfile,
  initialAdminProfileShouldRefetch,
}: {
  shouldLoadAdminProfile: boolean
  isAdminRoute: boolean
  initialAdminProfile: AdminProfile | null
  initialAdminProfileShouldRefetch: boolean
}): boolean =>
  shouldLoadAdminProfile &&
  (isAdminRoute ||
    initialAdminProfile == null ||
    initialAdminProfileShouldRefetch)

export const isPublicBlogRoutePath = (pathname: string): boolean =>
  pathname === "/" ||
  pathname === "/series" ||
  pathname === "/tags" ||
  pathname === "/tags/[tag]" ||
  pathname === "/projects" ||
  pathname === "/company" ||
  pathname === "/about" ||
  pathname === "/posts/[id]"

const RootLayout = ({
  children,
  initialAdminProfile = null,
  initialLanguage,
}: Props) => {
  // Enforce intentional light-only DOM/query scheme (PR 1275 / HIG P5-5).
  useScheme()
  const { pathname } = useRouter()
  const isPublicBlogRoute = isPublicBlogRoutePath(pathname)
  const isStandaloneSurfaceRoute = isStandaloneSurfacePathname(pathname)
  const isFullBleedRoute = isStandaloneSurfaceRoute || isFullBleedBlogPathname(pathname)
  const LayoutShell = isFullBleedRoute ? StandaloneShell : StyledMain
  const adminProfile = useAdminProfile(initialAdminProfile)
  const effectiveScheme = "light"
  const effectiveBlogDesign = "legacy"
  const headerBlogTitle = (isPublicBlogRoute && adminProfile?.blogTitle?.trim()) || CONFIG.blog.title

  useEffect(() => {
    if (typeof window === "undefined") return
    if (process.env.NODE_ENV !== "production") return

    const isBenignRouteCancellationMessage = (value: unknown): boolean => {
      if (typeof value === "string") {
        return value.toLowerCase().includes(INITIAL_PROPS_CANCELLED_MESSAGE)
      }

      if (value instanceof Error) {
        return value.message.toLowerCase().includes(INITIAL_PROPS_CANCELLED_MESSAGE)
      }

      if (typeof value === "object" && value !== null && "message" in value) {
        const message = (value as { message?: unknown }).message
        if (typeof message === "string") {
          return message.toLowerCase().includes(INITIAL_PROPS_CANCELLED_MESSAGE)
        }
      }

      return false
    }

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      if (!isNavigationCancelledError(event.reason) && !isRequestCancelledError(event.reason)) return
      event.preventDefault()
    }

    const handleWindowError = (event: ErrorEvent) => {
      const reason = event.error ?? event.message
      if (
        !isNavigationCancelledError(reason) &&
        !isRequestCancelledError(reason) &&
        !isBenignRouteCancellationMessage(reason)
      ) {
        return
      }
      event.preventDefault()
    }

    window.addEventListener("unhandledrejection", handleUnhandledRejection)
    window.addEventListener("error", handleWindowError)
    return () => {
      window.removeEventListener("unhandledrejection", handleUnhandledRejection)
      window.removeEventListener("error", handleWindowError)
    }
  }, [])

  return (
    <LanguageProvider initialLanguage={initialLanguage}>
      <ThemeProvider scheme={effectiveScheme} blogDesign={effectiveBlogDesign}>
        <RootAdminProfileContext.Provider value={adminProfile}>
          <SkipToMainNavigation />
          {isStandaloneSurfaceRoute ? null : (
            <Header fullWidth={false} blogTitle={headerBlogTitle} />
          )}
          <LayoutShell
            id={isFullBleedRoute ? undefined : "main-content"}
            tabIndex={isFullBleedRoute ? undefined : -1}
            $fullBleed={isFullBleedRoute}
          >
            {children}
          </LayoutShell>
          {isFullBleedRoute ? null : (
            <SiteFooterShell>
              <Footer />
            </SiteFooterShell>
          )}
        </RootAdminProfileContext.Provider>
      </ThemeProvider>
    </LanguageProvider>
  )
}

export default RootLayout

const SkipToMainNavigation = () => {
  const { t } = useLanguage()
  return <SkipToMainLink href="#main-content">{t("skipToMainContent")}</SkipToMainLink>
}

const SkipToMainLink = styled.a`
  position: fixed;
  top: -120px;
  left: 16px;
  z-index: ${zIndexes.confirmDialog + 10};
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 16px;
  border-radius: 0.375rem;
  border: 2px solid ${({ theme }) => theme.colors.indigo8};
  background: ${({ theme }) => theme.colors.gray12};
  color: ${({ theme }) => theme.publicDesign.readableSurface};
  font-size: 0.875rem;
  font-weight: 700;
  line-height: 1;
  text-decoration: none;
  white-space: nowrap;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  overflow: hidden;

  &:focus,
  &:focus-visible {
    top: 12px;
    clip: auto;
    clip-path: none;
    overflow: visible;
    outline: 2px solid var(--aq-focus-ring);
    outline-offset: 2px;
  }
`

const StyledMain = styled.main<{ $fullBleed?: boolean }>`
  margin: 0 auto;
  box-sizing: border-box;
  width: 100%;
  max-width: ${({ $fullBleed }) => ($fullBleed ? "none" : "64rem")};
  padding-left: ${({ $fullBleed }) => ($fullBleed ? "0" : "1rem")};
  padding-right: ${({ $fullBleed }) => ($fullBleed ? "0" : "1rem")};
  overflow-x: ${({ $fullBleed }) => ($fullBleed ? "clip" : "visible")};

  &:focus {
    outline: none;
  }

  ${({ $fullBleed }) =>
    $fullBleed
      ? ""
      : `
        @media (min-width: 640px) {
          padding-left: 1.5rem;
          padding-right: 1.5rem;
        }

        @media (min-width: 1280px) {
          padding-left: 0;
          padding-right: 0;
        }
      `}
`

/**
 * 같은 껍데기의 non-landmark 버전. 스타일을 복사하지 않고 `withComponent`로 태그만 바꾼다 - 복사하면
 * 한쪽 폭·overflow 규칙이 조용히 갈라진다.
 */
const StandaloneShell = StyledMain.withComponent("div")

const SiteFooterShell = styled.div`
  margin: 0 auto;
  box-sizing: border-box;
  width: 100%;
  max-width: 64rem;
  padding: 0 1rem 2rem;

  @media (min-width: 640px) {
    padding-left: 1.5rem;
    padding-right: 1.5rem;
  }

  @media (min-width: 1280px) {
    padding-left: 0;
    padding-right: 0;
  }
`
