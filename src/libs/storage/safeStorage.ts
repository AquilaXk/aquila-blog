export type SafeStorageArea = "local" | "session"

const readRawStorage = (area: SafeStorageArea): Storage | null => {
  if (typeof window === "undefined") return null
  if (area === "local") {
    return window.localStorage ?? null
  }
  return window.sessionStorage ?? null
}

/**
 * 쿠키·스토리지 차단 환경의 SecurityError를 삼키고 Storage 핸들을 반환한다.
 * SSR 환경이나 차단 환경에서는 null을 반환한다.
 */
export const getSafeStorage = (area: SafeStorageArea): Storage | null => {
  if (typeof window === "undefined") return null
  try {
    return readRawStorage(area)
  } catch {
    return null
  }
}

export const getSafeLocalStorage = (): Storage | null => getSafeStorage("local")

export const getSafeSessionStorage = (): Storage | null => getSafeStorage("session")

/**
 * 명시적 오류 안내가 필요한 쓰기/초안 관리 경로에서 Storage 핸들을 조회한다.
 * SSR 환경에서는 null을 반환하며, 브라우저 스토리지 차단 시 SecurityError를 호출부에 전달한다.
 */
export const requireSafeStorage = (area: SafeStorageArea): Storage | null => {
  if (typeof window === "undefined") return null
  const storage = area === "local" ? window.localStorage : window.sessionStorage
  if (!storage) {
    throw new DOMException("Storage access denied", "SecurityError")
  }
  return storage
}

export const safeStorageGetItem = (area: SafeStorageArea, key: string): string | null => {
  const storage = getSafeStorage(area)
  if (!storage) return null
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

export const safeStorageSetItem = (area: SafeStorageArea, key: string, value: string): boolean => {
  const storage = getSafeStorage(area)
  if (!storage) return false
  try {
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export const safeStorageRemoveItem = (area: SafeStorageArea, key: string): boolean => {
  const storage = getSafeStorage(area)
  if (!storage) return false
  try {
    storage.removeItem(key)
    return true
  } catch {
    return false
  }
}

export const safeStorageKeys = (area: SafeStorageArea): string[] => {
  const storage = getSafeStorage(area)
  if (!storage) return []
  try {
    const keys: string[] = []
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key !== null) keys.push(key)
    }
    return keys
  } catch {
    return []
  }
}
