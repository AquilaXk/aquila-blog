import { memo, type MutableRefObject, type Ref, type RefObject } from "react"
import Link from "next/link"
import AppIcon from "src/components/icons/AppIcon"
import ProfileImage from "src/components/ProfileImage"
import { useLanguage } from "src/libs/language"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import type { TPost } from "src/types"
import type { TocItem } from "./PostDetailTocModel"

export type ShareFeedback = "copied" | "shared" | "failed" | null

export const resolveFloatingShareFeedbackLabel = (
  shareFeedback: Exclude<ShareFeedback, null>,
  isEnglish: boolean = false
): string => {
  switch (shareFeedback) {
    case "failed":
      return isEnglish ? "Failed to share" : "공유 실패"
    case "shared":
      return isEnglish ? "Shared" : "공유 완료"
    case "copied":
      return isEnglish ? "Link copied" : "복사 완료"
    default: {
      const _exhaustive: never = shareFeedback
      return _exhaustive
    }
  }
}

export const formatLikeAriaLabel = (likeLabel: string, count: number, isEnglish: boolean) =>
  isEnglish ? `${likeLabel} (${count})` : `${likeLabel} (현재 ${count}개)`

type RightTocRailProps = {
  railRef: RefObject<HTMLElement | null>
  innerRef: RefObject<HTMLElement | null>
  listRef: RefObject<HTMLOListElement | null>
  buttonRefsById?: MutableRefObject<Map<string, HTMLElement>>
  active: boolean
  showStickyToc: boolean
  visibleTocItems: TocItem[]
  activeTocId: string
  hasDepth4Toc: boolean
  showDetailedToc: boolean
  onToggleDetailed: () => void
  onNavigate: (id: string) => void
}

export const RightTocRail = memo(function RightTocRail({
  railRef,
  innerRef,
  listRef,
  buttonRefsById,
  active,
  showStickyToc,
  visibleTocItems,
  activeTocId,
  hasDepth4Toc,
  showDetailedToc,
  onToggleDetailed,
  onNavigate,
}: RightTocRailProps) {
  const { t } = useLanguage()
  return (
    <div ref={railRef as Ref<HTMLDivElement>} className="rightRail" data-hybrid-active={active} aria-hidden={!showStickyToc}>
      {showStickyToc ? (
        <nav ref={innerRef as Ref<HTMLElement>} className="rightRailInner" aria-label={t("postTocLabel")}>
          <div className="rightRailHead">
            <div className="rightRailTitleGroup">
              <h2 className="rightRailTitle">{t("postTocLabel")}</h2>
            </div>
            {hasDepth4Toc && (
              <button
                type="button"
                className="tocDepthToggle"
                onClick={onToggleDetailed}
                aria-pressed={showDetailedToc}
              >
                {showDetailedToc ? t("postTocHideDetailed") : t("postTocShowDetailed")}
              </button>
            )}
          </div>
          <ol ref={listRef as Ref<HTMLOListElement>}>
            {visibleTocItems.map((item) => {
              const isItemActive = activeTocId === item.id
              return (
                <li key={item.id} data-level={item.level} data-active={isItemActive}>
                  <a
                    ref={(node) => {
                      if (!buttonRefsById) return
                      if (node) {
                        buttonRefsById.current.set(item.id, node)
                      } else {
                        buttonRefsById.current.delete(item.id)
                      }
                    }}
                    href={`#${item.id}`}
                    data-active={isItemActive}
                    aria-current={isItemActive ? "location" : undefined}
                    title={item.text}
                    onClick={(event) => {
                      if (
                        event.defaultPrevented ||
                        event.button !== 0 ||
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.altKey
                      ) {
                        return
                      }
                      event.preventDefault()
                      onNavigate(item.id)
                    }}
                  >
                    {item.text}
                  </a>
                </li>
              )
            })}
          </ol>
        </nav>
      ) : null}
    </div>
  )
})

export type PostLayoutSidebarProps = {
  authorName: string
  authorImageSrc: string
  readingMinutes?: number
  tags: string[]
  isPostType: boolean
  shareFeedback: ShareFeedback
  onSharePost: () => void
  previousPost: TPost | null
  nextPost: TPost | null
  railRef: RefObject<HTMLElement | null>
  innerRef: RefObject<HTMLElement | null>
  listRef: RefObject<HTMLOListElement | null>
  buttonRefsById: MutableRefObject<Map<string, HTMLElement>>
  active: boolean
  showStickyToc: boolean
  visibleTocItems: TocItem[]
  activeTocId: string
  hasDepth4Toc: boolean
  showDetailedToc: boolean
  onToggleDetailed: () => void
  onNavigate: (id: string) => void
}

export const PostLayoutSidebar = memo(function PostLayoutSidebar({
  authorName,
  authorImageSrc,
  readingMinutes,
  tags,
  isPostType,
  shareFeedback,
  onSharePost,
  previousPost,
  nextPost,
  railRef,
  innerRef,
  listRef,
  buttonRefsById,
  active,
  showStickyToc,
  visibleTocItems,
  activeTocId,
  hasDepth4Toc,
  showDetailedToc,
  onToggleDetailed,
  onNavigate,
}: PostLayoutSidebarProps) {
  const { t, language } = useLanguage()
  const isEnglish = language === "en"
  const readingCopy =
    readingMinutes && readingMinutes > 0
      ? isEnglish
        ? `${readingMinutes}${t("postReadingMinutes")}`
        : `약 ${readingMinutes}${t("postReadingMinutes")}`
      : ""

  return (
    <aside className="postSidebar" aria-label={t("postSidebarAria")}>
      <dl className="sidebarAuthorList">
        <dt className="srOnly">{t("metaAuthor")}</dt>
        <dd className="sidebarAuthorRow">
          <div className="sidebarAvatar">
            {authorImageSrc ? (
              <ProfileImage
                src={authorImageSrc}
                alt={`${authorName} profile image`}
                fillContainer
                width={38}
                height={38}
              />
            ) : (
              <span className="sidebarAvatarFallback" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              </span>
            )}
          </div>
          <div className="sidebarAuthorInfo">
            <span className="sidebarAuthorName">{authorName}</span>
            {readingCopy ? (
              <span className="sidebarAuthorStats">{readingCopy}</span>
            ) : null}
          </div>
        </dd>
      </dl>

      <div className="sidebarDivided">
        {tags.length > 0 ? (
          <div className="sidebarSection">
            <h2 className="sidebarHeading">{isEnglish ? "Tags" : "태그"}</h2>
            <div className="sidebarTagList">
              {tags.map((tag) => (
                <Link key={tag} href={`/?tag=${encodeURIComponent(tag)}`} className="sidebarTagLink">
                  {tag}
                </Link>
              ))}
            </div>
          </div>
        ) : null}

        {isPostType ? (
          <div className="sidebarSection">
            <h2 className="sidebarHeading">{isEnglish ? "Share" : "공유"}</h2>
            <div
              className="sidebarActionsRow"
              role="group"
              aria-label={isEnglish ? "Post actions" : "게시글 공유"}
            >
              <button
                type="button"
                className="sidebarActionButton"
                aria-label={t("postShareAria")}
                onClick={onSharePost}
              >
                <AppIcon name="share" />
                <span>
                  {shareFeedback
                    ? resolveFloatingShareFeedbackLabel(shareFeedback, isEnglish)
                    : t("postShareAction")}
                </span>
              </button>
            </div>
          </div>
        ) : null}

        {previousPost || nextPost ? (
          <div className="sidebarSection sidebarAdjacentGroup">
            {previousPost ? (
              <div>
                <h2 className="sidebarHeading">{isEnglish ? "Previous Article" : "이전 글"}</h2>
                <Link href={toCanonicalPostPath(previousPost.id, previousPost.slug)} className="sidebarAdjacentLink">
                  {previousPost.title || (isEnglish ? "Untitled" : "제목 없음")}
                </Link>
              </div>
            ) : null}
            {nextPost ? (
              <div>
                <h2 className="sidebarHeading">{isEnglish ? "Next Article" : "다음 글"}</h2>
                <Link href={toCanonicalPostPath(nextPost.id, nextPost.slug)} className="sidebarAdjacentLink">
                  {nextPost.title || (isEnglish ? "Untitled" : "제목 없음")}
                </Link>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="sidebarBackWrap">
        <Link href="/" className="sidebarBackLink">
          <span aria-hidden="true">←</span>
          <span>{t("postAllPosts")}</span>
        </Link>
      </div>

      {showStickyToc ? (
        <div className="sidebarStickySlot">
          <RightTocRail
            railRef={railRef}
            innerRef={innerRef}
            listRef={listRef}
            buttonRefsById={buttonRefsById}
            active={active}
            showStickyToc={showStickyToc}
            visibleTocItems={visibleTocItems}
            activeTocId={activeTocId}
            hasDepth4Toc={hasDepth4Toc}
            showDetailedToc={showDetailedToc}
            onToggleDetailed={onToggleDetailed}
            onNavigate={onNavigate}
          />
        </div>
      ) : null}
    </aside>
  )
})
