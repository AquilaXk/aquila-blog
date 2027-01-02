import styled from "@emotion/styled"
import { srOnlyClassStyles } from "src/design-system/srOnly"
import { breakpoint, control } from "src/design-system/tokens"
import { zIndexes } from "src/styles/zIndexes"
import { mobileTocStyles, MobileSummaryBar, RelatedSection } from "./PostDetailSection.styles"

export const StyledWrapper = styled.div`
  width: 100%;
  max-width: none;
  box-sizing: border-box;
  margin: 0 auto;
  min-width: 0;
  padding: 0;
  color: var(--aq-text);
  position: relative;
  z-index: 0;
  isolation: isolate;

  ${srOnlyClassStyles}

  .detailReadProgress {
    position: fixed;
    top: 0;
    left: 0;
    z-index: ${zIndexes.header + 1};
    width: 100%;
    height: 2px;
    pointer-events: none;

    span {
      display: block;
      width: 100%;
      height: 100%;
      transform: scaleX(0);
      transform-origin: left center;
      will-change: transform;
      background: var(--aq-accent, var(--aq-accent-link));
    }
  }

  .detailHero {
    width: 100%;
    margin: 0 auto;
    padding: 0;
    box-sizing: border-box;
  }

  .detailLayout {
    display: grid;
    width: 100%;
    margin: 0 auto;
    grid-template-columns: 240px minmax(0, 1fr);
    column-gap: 2.5rem;
    align-items: start;
    padding: 2rem 0 2.5rem;
    min-width: 0;
    overflow: visible;
  }

  .detailPostFooterLayout {
    display: grid;
    width: 100%;
    margin: 0 auto;
    grid-template-columns: 240px minmax(0, 1fr);
    column-gap: 2.5rem;
    padding: 0 0 3.5rem;
    min-width: 0;
  }

  .detailPostFooterColumn {
    grid-column: 2;
    min-width: 0;
    display: grid;
    gap: 0;
  }

  .detailArticleBody {
    margin: 0;
    max-width: var(--article-readable-width, 44rem);
    display: grid;
    gap: 0;
    min-width: 0;
    width: 100%;
    position: relative;
    z-index: 0;
  }

  .detailArticleBody > * {
    min-width: 0;
  }

  .postSidebar {
    min-width: 0;
    align-self: stretch;
    display: flex;
    flex-direction: column;
    font-size: 0.875rem;
    line-height: 1.25rem;
  }

  .sidebarAuthorList {
    margin: 0;
    padding: 0 0 1.5rem;
    border-bottom: 1px solid var(--aq-border);
  }

  .sidebarAuthorRow {
    margin: 0;
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .sidebarAvatar {
    position: relative;
    width: 38px;
    height: 38px;
    flex-shrink: 0;
    border-radius: 9999px;
    overflow: hidden;
    background: var(--aq-surface-subtle);
    box-shadow: inset 0 0 0 1px var(--aq-border);

    img {
      object-fit: cover;
      object-position: center 38%;
    }
  }

  .sidebarAvatarFallback {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--aq-muted);
  }

  .sidebarAuthorInfo {
    display: grid;
    gap: 0.125rem;
    min-width: 0;
  }

  .sidebarAuthorName {
    color: var(--aq-text);
    font-size: 0.875rem;
    font-weight: 600;
    line-height: 1.25rem;
    overflow-wrap: anywhere;
  }

  .sidebarAuthorStats {
    color: var(--aq-muted);
    font-size: 0.75rem;
    line-height: 1.15rem;
    font-variant-numeric: tabular-nums;

    .stats,
    .statChip {
      display: inline;
    }
  }

  .sidebarDivided {
    display: flex;
    flex-direction: column;
  }

  .sidebarSection {
    padding: 1.25rem 0;
    border-bottom: 1px solid var(--aq-border);
  }

  .sidebarHeading {
    margin: 0 0 0.375rem;
    color: var(--aq-muted);
    font-size: 0.75rem;
    line-height: 1rem;
    font-weight: 600;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }

  .sidebarTagList {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
  }

  .sidebarTagLink {
    display: inline-flex;
    align-items: center;
    padding: 0.25rem 0.5rem;
    border-radius: var(--aq-radius-xs, 2.4px);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface-subtle);
    color: var(--aq-text);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    line-height: 1.25rem;
    font-weight: 500;
    text-decoration: none;
    transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;

    &:hover {
      background: var(--aq-accent-muted);
      border-color: var(--aq-accent-edge, var(--aq-accent));
      color: var(--aq-accent-link, var(--aq-accent));
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: var(--aq-radius-xs, 2.4px);
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
      min-width: ${control.lg}px;
      justify-content: center;
    }
  }

  .sidebarActionsRow {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.35rem;
  }

  .sidebarActionButton {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: 36px;
    padding: 0 0.75rem;
    border-radius: var(--aq-radius-xs, 2.4px);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text-secondary);
    font-size: 0.875rem;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background-color 150ms ease;

    &:hover:not(:disabled) {
      border-color: var(--aq-accent-edge, var(--aq-accent));
      color: var(--aq-accent-link, var(--aq-accent));
      background: var(--aq-accent-muted);
    }

    &[data-active="true"] {
      border-color: var(--aq-accent-edge, var(--aq-accent));
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link, var(--aq-accent));
    }

    &:disabled {
      opacity: 0.72;
      cursor: default;
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 2px;
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
      min-width: ${control.lg}px;
    }
  }

  .sidebarStickySlot {
    position: sticky;
    top: calc(var(--app-header-height, 65px) + 1.25rem);
    align-self: stretch;
    margin-top: 1.25rem;
    padding-top: 0;
  }

  .sidebarBackWrap {
    padding: 1.25rem 0;
    border-bottom: 1px solid var(--aq-border);

    &:last-child {
      padding-bottom: 0;
      border-bottom: 0;
    }
  }

  .sidebarBackLink {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: 36px;
    padding: 0 0.75rem;
    border-radius: var(--aq-radius-xs, 2.4px);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text-secondary);
    font-size: 0.875rem;
    font-weight: 500;
    text-decoration: none;
    transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;

    &:hover {
      border-color: var(--aq-accent-edge, var(--aq-accent));
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link, var(--aq-accent));
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: var(--aq-radius-xs, 2.4px);
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
      min-width: ${control.lg}px;
    }
  }

  .rightRail {
    min-width: 0;
    width: 100%;
    overflow: visible;
  }

  .rightRailInner {
    padding: 0;
    background: transparent;

    .rightRailHead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      margin-bottom: 0.75rem;
    }

    .rightRailTitleGroup {
      min-width: 0;
    }

    .rightRailTitle {
      margin: 0;
      color: var(--aq-muted);
      font-size: 0.75rem;
      line-height: 1rem;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .tocDepthToggle {
      border: 1px solid var(--aq-border);
      border-radius: var(--aq-radius-xs, 2.4px);
      background: var(--aq-surface);
      color: var(--aq-text-secondary);
      font-size: 0.75rem;
      font-weight: 500;
      line-height: 1;
      min-height: 28px;
      padding: 0 0.5rem;
      cursor: pointer;
      flex-shrink: 0;
      transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;

      &:hover {
        color: var(--aq-accent-link, var(--aq-accent));
        background: var(--aq-accent-muted);
        border-color: var(--aq-accent-edge, var(--aq-accent));
      }

      &:focus-visible {
        outline: 1px solid var(--aq-focus-ring);
        outline-offset: 2px;
      }

      @media (pointer: coarse) {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: ${control.lg}px;
        min-width: ${control.lg}px;
        padding: 0 0.75rem;
      }
    }

    ol {
      margin: 0;
      padding: 0;
      list-style: none;
      display: block;
      border-left: 1px solid var(--aq-border);
      max-height: min(28rem, calc(100vh - 14rem));
      overflow-y: auto;
      overflow-x: hidden;
      scrollbar-width: thin;
      scroll-target-group: auto;
    }

    li {
      min-width: 0;
      margin: 0 0 0 -1px;
      border-left: 1px solid transparent;
      padding: 0 0 0 0.875rem;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    li[data-active="true"] {
      border-left-color: var(--aq-accent-link, var(--aq-accent));
      box-shadow: inset 1px 0 0 var(--aq-accent-link, var(--aq-accent));
    }

    li[data-level="3"] a,
    li[data-level="3"] button {
      padding-left: 0.5rem;
      font-size: 0.75rem;
    }

    li[data-level="4"] a,
    li[data-level="4"] button {
      padding-left: 0.9rem;
      font-size: 0.75rem;
    }

    ol a,
    ol button {
      width: 100%;
      display: flex;
      align-items: center;
      text-align: left;
      text-decoration: none;
      border: 0;
      border-radius: 0;
      min-height: ${control.lg}px;
      box-sizing: border-box;
      max-width: 100%;
      padding: 0.45rem 0;
      background: transparent;
      color: var(--aq-muted);
      font-size: 0.875rem;
      line-height: 1.4;
      cursor: pointer;
      white-space: normal;
      overflow-wrap: anywhere;
      word-break: keep-all;
      transition: color 0.15s ease;
    }

    ol a:hover,
    ol button:hover {
      color: var(--aq-text);
    }

    ol a[data-active="true"],
    ol button[data-active="true"] {
      color: var(--aq-accent-link, var(--aq-accent));
      font-weight: 600;
    }
  }

  @media (max-width: ${breakpoint.lg - 1}px) {
    .detailLayout,
    .detailPostFooterLayout {
      width: auto;
      display: block;
    }

    .detailLayout {
      padding: 1.5rem 0 2rem;
    }

    .detailPostFooterLayout {
      padding: 0 0 2.5rem;
    }

    .detailPostFooterColumn {
      grid-column: auto;
    }

    .postSidebar {
      display: none;
    }

    .detailArticleBody {
      max-width: none;
    }
  }

  ${mobileTocStyles}

  @media print {
    background: white !important;
    color: black !important;

    .detailReadProgress,
    .postSidebar,
    .rightRail,
    .mobileToc,
    .actions,
    .likeButton,
    .shareButton,
    .shareFeedbackPill,
    button[aria-label="Back to top"],
    button[aria-label="맨 위로 이동"],
    nav[aria-label="이전 및 다음 글"],
    nav[aria-label="Previous and next posts"],
    .mobileMetaTags,
    .mobileBackWrap,
    ${MobileSummaryBar},
    ${RelatedSection} {
      display: none !important;
    }

    .detailLayout,
    .detailHero,
    article {
      display: block !important;
      width: 100% !important;
      max-width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
    }
  }
`

export const BodySection = styled.div`
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
  width: 100%;
  min-width: 0;

  .markdownLoadingSkeleton {
    margin-top: 1.65rem;
    min-height: clamp(18rem, 42vh, 28rem);
    display: grid;
    align-content: start;
    gap: 0.9rem;
  }

  .markdownLoadingSkeleton .skeletonLine {
    display: block;
    height: 1rem;
    border-radius: 4px;
    background: var(--aq-border);
  }

  .markdownLoadingSkeleton .skeletonLineWide {
    width: 82%;
  }

  .markdownLoadingSkeleton .skeletonLineFull {
    width: 96%;
  }

  .markdownLoadingSkeleton .skeletonLineMid {
    width: 68%;
  }
`
