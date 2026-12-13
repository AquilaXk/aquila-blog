import { useCallback, useEffect, useRef, useState } from "react"
import { useLanguage } from "src/libs/language"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import type { PostDetail as PostDetailType } from "src/types"

type ShareFeedback = "copied" | "shared" | "failed"

type UsePostDetailEngagementActionsArgs = {
  data?: PostDetailType
  postId: string
}

export const usePostDetailEngagementActions = ({
  data,
  postId,
}: UsePostDetailEngagementActionsArgs) => {
  const { t } = useLanguage()
  const shareFeedbackResetTimerRef = useRef<number | null>(null)
  const [shareFeedback, setShareFeedback] = useState<ShareFeedback | null>(null)

  useEffect(() => {
    return () => {
      if (typeof window === "undefined") return
      if (shareFeedbackResetTimerRef.current !== null) {
        window.clearTimeout(shareFeedbackResetTimerRef.current)
      }
    }
  }, [])

  const flashShareFeedback = useCallback((next: ShareFeedback) => {
    if (typeof window === "undefined") return
    setShareFeedback(next)
    if (shareFeedbackResetTimerRef.current !== null) {
      window.clearTimeout(shareFeedbackResetTimerRef.current)
    }
    shareFeedbackResetTimerRef.current = window.setTimeout(() => {
      setShareFeedback(null)
    }, 1600)
  }, [])

  const handleSharePost = useCallback(async () => {
    if (!data) return
    const canonicalPath = toCanonicalPostPath(postId, data.slug)
    const shareUrl =
      typeof window !== "undefined" ? window.location.href.split("#")[0] : canonicalPath

    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({
          title: data.title,
          url: shareUrl,
        })
        flashShareFeedback("shared")
        return
      }

      const { copyTextWithClipboardApi } = await import("src/libs/clipboardApi")
      const copyStatus = await copyTextWithClipboardApi(shareUrl)
      if (copyStatus === "copied") {
        flashShareFeedback("copied")
        return
      }
      if (copyStatus === "failed") {
        flashShareFeedback("failed")
        return
      }

      if (typeof window !== "undefined" && typeof window.prompt === "function") {
        const promptResult = window.prompt(t("postSharePrompt"), shareUrl)
        if (promptResult !== null) {
          flashShareFeedback("copied")
        }
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return
      }
      flashShareFeedback("failed")
    }
  }, [data, flashShareFeedback, postId, t])

  return {
    handleSharePost,
    shareFeedback,
  }
}
