import { expect, test } from "@playwright/test"
import { canPrefetchOnCurrentNetwork } from "../../src/routes/Feed/PostList/PostCard"

const restoreGlobalProperty = (
  key: "navigator" | "document",
  descriptor: PropertyDescriptor | undefined
) => {
  if (descriptor) {
    Object.defineProperty(globalThis, key, descriptor)
  } else {
    delete (globalThis as Record<string, unknown>)[key]
  }
}

test.describe("PostCard network-aware prefetching", () => {
  test("allows prefetch on online visible fast network without saveData", () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document")

    try {
      Object.defineProperty(globalThis, "navigator", {
        value: {
          onLine: true,
          connection: { saveData: false, effectiveType: "4g" },
        },
        configurable: true,
        writable: true,
      })
      Object.defineProperty(globalThis, "document", {
        value: { visibilityState: "visible" },
        configurable: true,
        writable: true,
      })

      expect(canPrefetchOnCurrentNetwork()).toBe(true)
    } finally {
      restoreGlobalProperty("navigator", originalNavigator)
      restoreGlobalProperty("document", originalDocument)
    }
  })

  test("blocks prefetch when saveData is enabled", () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document")

    try {
      Object.defineProperty(globalThis, "navigator", {
        value: {
          onLine: true,
          connection: { saveData: true, effectiveType: "4g" },
        },
        configurable: true,
        writable: true,
      })
      Object.defineProperty(globalThis, "document", {
        value: { visibilityState: "visible" },
        configurable: true,
        writable: true,
      })

      expect(canPrefetchOnCurrentNetwork()).toBe(false)
    } finally {
      restoreGlobalProperty("navigator", originalNavigator)
      restoreGlobalProperty("document", originalDocument)
    }
  })

  test("blocks prefetch on 2g or slow-2g connections", () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document")

    try {
      Object.defineProperty(globalThis, "navigator", {
        value: {
          onLine: true,
          connection: { saveData: false, effectiveType: "2g" },
        },
        configurable: true,
        writable: true,
      })
      Object.defineProperty(globalThis, "document", {
        value: { visibilityState: "visible" },
        configurable: true,
        writable: true,
      })
      expect(canPrefetchOnCurrentNetwork()).toBe(false)

      Object.defineProperty(globalThis, "navigator", {
        value: {
          onLine: true,
          connection: { saveData: false, effectiveType: "slow-2g" },
        },
        configurable: true,
        writable: true,
      })
      expect(canPrefetchOnCurrentNetwork()).toBe(false)
    } finally {
      restoreGlobalProperty("navigator", originalNavigator)
      restoreGlobalProperty("document", originalDocument)
    }
  })

  test("blocks prefetch when page is in background (hidden)", () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document")

    try {
      Object.defineProperty(globalThis, "navigator", {
        value: {
          onLine: true,
          connection: { saveData: false, effectiveType: "4g" },
        },
        configurable: true,
        writable: true,
      })
      Object.defineProperty(globalThis, "document", {
        value: { visibilityState: "hidden" },
        configurable: true,
        writable: true,
      })

      expect(canPrefetchOnCurrentNetwork()).toBe(false)
    } finally {
      restoreGlobalProperty("navigator", originalNavigator)
      restoreGlobalProperty("document", originalDocument)
    }
  })

  test("blocks prefetch when offline", () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator")
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document")

    try {
      Object.defineProperty(globalThis, "navigator", {
        value: {
          onLine: false,
          connection: { saveData: false, effectiveType: "4g" },
        },
        configurable: true,
        writable: true,
      })
      Object.defineProperty(globalThis, "document", {
        value: { visibilityState: "visible" },
        configurable: true,
        writable: true,
      })

      expect(canPrefetchOnCurrentNetwork()).toBe(false)
    } finally {
      restoreGlobalProperty("navigator", originalNavigator)
      restoreGlobalProperty("document", originalDocument)
    }
  })
})
