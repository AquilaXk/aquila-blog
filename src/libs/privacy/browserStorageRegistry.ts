import { FEED_EXPLORER_RESTORE_KEY_PREFIX } from "src/libs/feed/feedRestoreCache"

export type BrowserStorageArea = "cookie" | "localStorage" | "sessionStorage"

export type BrowserStorageRegistryEntry = {
  area: BrowserStorageArea
  key: string
  purpose: string
  required: boolean
  retention: string
  deletion: string
  stores: string
}

const siteLanguageStorageEntry = (
  area: "cookie" | "localStorage",
  retention: string,
  deletion: string,
): BrowserStorageRegistryEntry => ({
  area,
  key: "aquila_blog_lang",
  purpose: "site-language-preference",
  required: false,
  retention,
  deletion,
  stores: "site language preference ('ko' or 'en')",
})

export const registeredBrowserStorageKeys: BrowserStorageRegistryEntry[] = [
  siteLanguageStorageEntry(
    "cookie",
    "1 year or until browser storage is cleared",
    "manual toggle, browser cookie deletion",
  ),
  siteLanguageStorageEntry(
    "localStorage",
    "until language preference changes or browser storage is cleared",
    "browser storage deletion",
  ),
  {
    area: "sessionStorage",
    key: "__aquila_client_runtime_recovery__",
    purpose: "runtime-recovery-prefix",
    required: false,
    retention: "browser tab session",
    deletion: "tab close or browser storage deletion",
    stores: "client runtime recovery marker and reason",
  },
  {
    area: "sessionStorage",
    key: FEED_EXPLORER_RESTORE_KEY_PREFIX,
    purpose: "feed-restore-prefix",
    required: false,
    retention: "browser tab session",
    deletion: "tab close, feed restore cleanup, or browser storage deletion",
    stores: "feed explorer scroll, query, and snapshot restoration state",
  },
]
