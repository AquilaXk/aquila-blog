import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import { useIsomorphicLayoutEffect } from "src/libs/react/useIsomorphicLayoutEffect"
import { getSafeLocalStorage } from "src/libs/storage/safeStorage"
import { translations, type SiteLanguage, type TranslationKey } from "./translations"

export interface LanguageContextValue {
  language: SiteLanguage
  setLanguage: (lang: SiteLanguage) => void
  toggleLanguage: () => void
  t: (key: TranslationKey) => string
}

export const LANGUAGE_STORAGE_KEY = "aquila_blog_lang"
export const LANGUAGE_COOKIE_KEY = "aquila_blog_lang"

export const parseLanguagePreference = (
  cookieHeaderOrString?: string | null
): SiteLanguage | null => {
  if (!cookieHeaderOrString) return null
  const match = cookieHeaderOrString.match(/(?:^|;\s*)aquila_blog_lang="?([a-zA-Z-]+)"?(?:;|$)/)
  if (!match) return null
  const value = match[1].toLowerCase()
  if (value === "en" || value.startsWith("en-")) return "en"
  if (value === "ko" || value.startsWith("ko-")) return "ko"
  return null
}

const getClientDoc = () =>
  typeof document !== "undefined" ? document : typeof window !== "undefined" ? window.document : undefined
const getClientStorage = () => getSafeLocalStorage() ?? undefined

export const getClientStoredLanguage = (): SiteLanguage | null => {
  try {
    const fromCookie = parseLanguagePreference(getClientDoc()?.cookie)
    if (fromCookie) return fromCookie
    const fromStorage = getClientStorage()?.getItem(LANGUAGE_STORAGE_KEY)
    if (fromStorage) return parseLanguagePreference(`${LANGUAGE_COOKIE_KEY}=${fromStorage}`)
  } catch {
    // 쿠키·스토리지 접근이 차단된 환경(사설 모드·샌드박스 iframe)에서는 기본 언어로 폴백한다.
  }
  return null
}

export const setClientStoredLanguage = (lang: SiteLanguage): void => {
  try {
    getClientStorage()?.setItem(LANGUAGE_STORAGE_KEY, lang)
  } catch {
    // localStorage 쓰기가 차단되거나 용량 초과인 경우 메모리 상태만 유지한다.
  }
  try {
    const doc = getClientDoc()
    if (doc) {
      doc.cookie = `${LANGUAGE_COOKIE_KEY}=${lang}; path=/; max-age=31536000; SameSite=Lax`
      if (doc.documentElement) doc.documentElement.lang = lang === "ko" ? "ko-KR" : "en-US"
    }
  } catch {
    // 쿠키 쓰기나 문서 속성 갱신이 제한된 환경에서는 예외를 전파하지 않는다.
  }
}

export const LanguageContext = createContext<LanguageContextValue>({
  language: "ko",
  setLanguage: () => {},
  toggleLanguage: () => {},
  t: (key) => translations.ko[key] || "",
})

const syncDocumentLanguageAttributes = (lang: SiteLanguage): void => {
  try {
    const docEl = getClientDoc()?.documentElement
    if (!docEl) return
    docEl.lang = lang === "ko" ? "ko-KR" : "en-US"
    if (docEl.dataset) {
      docEl.dataset.aquilaLang = lang
    } else if (typeof docEl.setAttribute === "function") {
      docEl.setAttribute("data-aquila-lang", lang)
    }
  } catch {
    // 비표준 DOM 목(mock)이나 읽기 전용 문서 환경에서는 속성 동기화를 생략한다.
  }
}

const clearPendingLanguageBootstrap = (): void => {
  try {
    const doc = getClientDoc()
    if (!doc) return
    if (typeof doc.documentElement?.removeAttribute === "function") {
      doc.documentElement.removeAttribute("data-aquila-lang-pending")
    }
    if (typeof doc.querySelectorAll === "function") {
      const styles = doc.querySelectorAll('style[data-aquila-lang-bootstrap-style="true"]')
      styles.forEach((node) => node.parentNode?.removeChild(node))
    }
  } catch {
    // 초기 부트스트랩 스타일 노드가 이미 제거되었거나 DOM 접근이 제한된 경우 무시한다.
  }
}

export const LanguageProvider: React.FC<{
  children: ReactNode
  initialLanguage?: SiteLanguage
}> = ({ children, initialLanguage }) => {
  const [language, setLanguageState] = useState<SiteLanguage>(initialLanguage || "ko")

  useIsomorphicLayoutEffect(() => {
    const stored = getClientStoredLanguage()
    if (stored && stored !== language) {
      setLanguageState(stored)
      syncDocumentLanguageAttributes(stored)
      return
    }
    syncDocumentLanguageAttributes(language)
    clearPendingLanguageBootstrap()
  }, [])

  useIsomorphicLayoutEffect(() => {
    const stored = getClientStoredLanguage()
    syncDocumentLanguageAttributes(language)
    if (!stored || stored === language) {
      clearPendingLanguageBootstrap()
    }
  }, [language])

  const setLanguage = useCallback((newLang: SiteLanguage) => {
    setLanguageState(newLang)
    setClientStoredLanguage(newLang)
    clearPendingLanguageBootstrap()
  }, [])

  const toggleLanguage = useCallback(() => {
    setLanguage(language === "ko" ? "en" : "ko")
  }, [language, setLanguage])

  const t = useCallback(
    (key: TranslationKey): string => {
      const dict = translations[language] || translations.ko
      return dict[key] ?? translations.ko[key] ?? ""
    },
    [language]
  )

  const contextValue = useMemo(
    () => ({
      language,
      setLanguage,
      toggleLanguage,
      t,
    }),
    [language, setLanguage, toggleLanguage, t]
  )

  return <LanguageContext.Provider value={contextValue}>{children}</LanguageContext.Provider>
}

export const useLanguage = (): LanguageContextValue => useContext(LanguageContext)

export type { SiteLanguage, TranslationKey }

