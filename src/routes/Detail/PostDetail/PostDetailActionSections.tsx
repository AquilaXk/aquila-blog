/**
 * 참조 구현:
 * - fuma-nama/fumadocs (MIT License)
 * - shadcn-ui/ui (MIT License)
 */
import { memo } from "react"
import AppIcon from "src/components/icons/AppIcon"
import { useLanguage } from "src/libs/language"
import { MobileSummaryBar } from "./PostDetailSection.styles"
import {
  PostLayoutSidebar,
  RightTocRail,
  resolveFloatingShareFeedbackLabel,
  type ShareFeedback,
} from "./PostDetailDesktopRails"

export { PostLayoutSidebar, RightTocRail, resolveFloatingShareFeedbackLabel }

export const resolveMobileShareAriaLabel = (
  shareFeedback: ShareFeedback,
  isEnglish: boolean = false
): string => {
  if (shareFeedback === "failed") return isEnglish ? "Share failed, try again" : "공유 실패, 다시 시도"
  if (shareFeedback === "shared") return isEnglish ? "Shared" : "공유 완료"
  if (shareFeedback === "copied") return isEnglish ? "Link copied" : "공유 링크 복사 완료"
  return isEnglish ? "Share" : "공유"
}

export const resolveMobileShareButtonLabel = (
  shareFeedback: ShareFeedback,
  isEnglish: boolean = false
): string =>
  shareFeedback
    ? resolveFloatingShareFeedbackLabel(shareFeedback, isEnglish)
    : isEnglish
      ? "Share"
      : "공유"

export type MobileSummaryActionsProps = {
  shareFeedback: ShareFeedback
  onSharePost: () => void
}

export const MobileSummaryActions = memo(function MobileSummaryActions({
  shareFeedback,
  onSharePost,
}: MobileSummaryActionsProps) {
  const { language } = useLanguage()
  const isEnglish = language === "en"
  return (
    <MobileSummaryBar aria-label={isEnglish ? "Quick actions" : "빠른 공유"}>
      <button
        type="button"
        data-active={Boolean(shareFeedback)}
        data-feedback={Boolean(shareFeedback)}
        data-tone="accent"
        aria-live="polite"
        aria-label={resolveMobileShareAriaLabel(shareFeedback, isEnglish)}
        onClick={onSharePost}
      >
        <AppIcon name="share" />
        <span>{resolveMobileShareButtonLabel(shareFeedback, isEnglish)}</span>
      </button>
    </MobileSummaryBar>
  )
})
