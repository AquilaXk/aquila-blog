import { safeStorageKeys, safeStorageRemoveItem } from "src/libs/storage/safeStorage"

export const FEED_EXPLORER_RESTORE_KEY_PREFIX = "feed:explorer:state:v2"
export const FEED_EXPLORER_SNAPSHOT_SUFFIX = ":snapshot"
export const FEED_EXPLORER_CURSOR_SUFFIX = ":cursor"

export const clearFeedExplorerRestoreCache = () => {
  const keysToRemove = safeStorageKeys("session").filter((key) =>
    key.startsWith(FEED_EXPLORER_RESTORE_KEY_PREFIX)
  )
  keysToRemove.forEach((key) => {
    safeStorageRemoveItem("session", key)
  })
}
