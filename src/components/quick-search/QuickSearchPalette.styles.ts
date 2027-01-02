import styled from "@emotion/styled"
import { srOnlyClassStyles } from "src/design-system/srOnly"
import { control, layoutBreakpoint, overlayScrim } from "src/design-system/tokens"
import { shouldForwardNativeDialogProp } from "src/design-system/useNativeModalDialog"
import { zIndexes } from "src/styles/zIndexes"

export const QuickSearchDialog = styled("dialog", {
  shouldForwardProp: shouldForwardNativeDialogProp,
})`
  width: min(calc(100vw - 2rem), 34rem);
  max-width: 34rem;
  max-height: calc(100dvh - 3rem);
  margin: clamp(5rem, 16vh, 8.5rem) auto auto;
  z-index: ${zIndexes.mobileSheet};
  overflow: hidden;
  padding: 0;
  border-radius: var(--aq-radius-sm);
  border: 1px solid var(--aq-border);
  background: var(--aq-surface);
  color: var(--aq-text);
  box-shadow: var(--aq-elev-2);
  overscroll-behavior: contain;

  &[open],
  &:modal {
    display: flex;
    flex-direction: column;
    overscroll-behavior: contain;
  }

  &::backdrop {
    overflow: hidden;
    overscroll-behavior: contain;
    background: ${overlayScrim.modal};
  }

  @media (max-width: ${layoutBreakpoint.navCompact}px) {
    width: calc(100vw - 1.5rem);
    max-width: calc(100vw - 1.5rem);
    max-height: calc(100dvh - 1.5rem);
    margin: max(0.75rem, env(safe-area-inset-top, 0px)) auto auto;
  }

  ${srOnlyClassStyles}

  .cmdRoot {
    display: flex;
    width: 100%;
    flex-direction: column;
    overflow: hidden;
    border-radius: var(--aq-radius-sm);
    background: var(--aq-surface);
    color: var(--aq-text);
  }

  .qsHeader {
    display: flex;
    height: 3.25rem;
    align-items: center;
    gap: 0.625rem;
    border-bottom: 1px solid var(--aq-border);
    padding: 0 0.875rem;
  }

  .qsSearchIcon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--aq-muted);
    flex-shrink: 0;
    pointer-events: none;
  }

  .qsInput {
    display: flex;
    height: 3.25rem;
    width: 100%;
    border-radius: 0;
    border: 0;
    background: transparent;
    padding: 0.75rem 0;
    color: var(--aq-text);
    font-size: 1rem;
    outline: none;
    appearance: none;
    -webkit-appearance: none;

    &::-webkit-search-decoration,
    &::-webkit-search-cancel-button {
      display: none;
      -webkit-appearance: none;
    }

    &::placeholder {
      color: var(--aq-muted);
      opacity: 1;
    }
  }

  .qsCloseBtn {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 26px;
    padding: 0 0.45rem;
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-xs);
    background: var(--aq-surface-subtle);
    color: var(--aq-text-secondary);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    line-height: 1;
    cursor: pointer;
    transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;

    @media (max-width: ${layoutBreakpoint.navCompact}px), (pointer: coarse) {
      min-width: ${control.lg}px;
      min-height: ${control.lg}px;
      padding: 0 0.625rem;
    }

    &:hover {
      border-color: var(--aq-accent-edge);
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }
  }

  .qsBody {
    max-height: 340px;
    scroll-padding-block: 0.25rem;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.375rem;
  }

  .qsStatus {
    margin: 0;
    padding: 1.5rem 1rem;
    text-align: center;
    color: var(--aq-muted);
    font-size: 0.875rem;
  }

  .qsChoseongHint {
    margin: 0;
    padding: 0.25rem 0.625rem 0.5rem;
    color: var(--aq-muted);
    font-size: 0.75rem;
    line-height: 1.4;
  }

  .qsChipsSection {
    padding: 0.5rem 0.625rem 0.625rem;
    border-bottom: 1px solid var(--aq-border);
  }

  .qsChipsHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-bottom: 0.45rem;
  }

  .qsChipsTitle {
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--aq-muted);
  }

  .qsChipsClearBtn {
    border: 0;
    background: transparent;
    color: var(--aq-accent-link);
    font-size: 0.75rem;
    font-weight: 600;
    padding: 0.125rem 0.35rem;
    border-radius: var(--aq-radius-xs);
    cursor: pointer;
    transition: background-color 0.15s ease;

    &:hover {
      background: var(--aq-accent-muted);
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }
  }

  .qsChipRow {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
  }

  .qsRecentChip {
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-xs);
    background: var(--aq-surface-subtle);
    overflow: hidden;
    transition: border-color 0.15s ease, background-color 0.15s ease;

    &:hover {
      border-color: var(--aq-accent-edge);
      background: var(--aq-accent-muted);
    }
  }

  .qsChipBtn {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 28px;
    padding: 0.15rem 0.55rem;
    border: 0;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-text);
    font-size: 0.75rem;
    font-weight: 500;
    cursor: pointer;
    transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;

    &:hover {
      color: var(--aq-accent-link);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: -1px;
      box-shadow: inset 0 0 0 3px var(--aq-focus-halo);
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
      padding: 0.25rem 0.75rem;
    }
  }

  .qsTagChipBtn {
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-xs);
    background: var(--aq-surface-subtle);
    font-family: var(--aq-font-mono);
    color: var(--aq-text);

    &:hover {
      border-color: var(--aq-accent-edge);
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link);
    }
  }

  .qsChipRemoveBtn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 24px;
    min-height: 28px;
    padding: 0 0.35rem 0 0.15rem;
    border: 0;
    background: transparent;
    color: var(--aq-muted);
    font-size: 0.75rem;
    cursor: pointer;

    &:hover {
      color: var(--aq-text);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: -1px;
      box-shadow: inset 0 0 0 3px var(--aq-focus-halo);
    }

    @media (pointer: coarse) {
      min-width: ${control.lg}px;
      min-height: ${control.lg}px;
    }
  }

  .qsGroup {
    overflow: hidden;
    padding: 0.25rem;
    color: var(--aq-text);
  }

  .qsGroupHeading {
    padding: 0.375rem 0.5rem;
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--aq-muted);
  }

  .qsList {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 2px;
  }

  li[role="none"] {
    border: 0;
  }

  .qsItemButton {
    position: relative;
    width: 100%;
    min-height: ${control.lg}px;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.25rem;
    border: 1px solid transparent;
    border-radius: var(--aq-radius-xs);
    padding: 0.55rem 0.75rem;
    background: transparent;
    color: var(--aq-text);
    font-size: 0.875rem;
    text-align: left;
    cursor: pointer;
    user-select: none;
    outline: none;
    transition: background-color 0.15s ease, border-color 0.15s ease;

    &:hover,
    &.active,
    &[data-selected="true"],
    &[aria-selected="true"] {
      background: var(--aq-accent-muted);
      border-color: var(--aq-accent-edge);
      color: var(--aq-text);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: -1px;
      box-shadow: inset 0 0 0 3px var(--aq-focus-halo);
    }
  }

  .qsItemTitleRow {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
    min-width: 0;
  }

  .qsItemTitle {
    min-width: 0;
    font-size: 0.875rem;
    font-weight: 600;
    line-height: 1.4;
    color: var(--aq-text);
    overflow-wrap: anywhere;
  }

  .qsItemDate {
    flex-shrink: 0;
    color: var(--aq-muted);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }

  .qsItemSummary {
    margin: 0;
    color: var(--aq-text-secondary);
    font-size: 0.875rem;
    line-height: 1.45;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .qsItemTags {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .qsItemTag {
    display: inline-flex;
    align-items: center;
    padding: 0.08rem 0.4rem;
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-xs);
    background: var(--aq-surface-subtle);
    color: var(--aq-text-secondary);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 500;
  }

  mark {
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    border-radius: var(--aq-radius-xs);
    padding: 0 0.14em;
    font-weight: 600;
  }

  .qsSeparator {
    height: 1px;
    background: var(--aq-border);
  }

  .qsFooter {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    flex-wrap: wrap;
    padding: 0.55rem 0.875rem;
    background: var(--aq-surface-subtle);
    color: var(--aq-muted);
    font-size: 0.75rem;
  }

  .qsHints {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.75rem;

    kbd {
      display: inline-flex;
      align-items: center;
      height: 20px;
      padding: 0 0.35rem;
      margin-right: 0.25rem;
      border-radius: var(--aq-radius-xs);
      border: 1px solid var(--aq-border);
      background: var(--aq-surface);
      font-family: var(--aq-font-mono);
      font-size: 0.75rem;
      font-weight: 600;
      color: var(--aq-text-secondary);
    }
  }

  .qsFeedLink {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 28px;
    padding: 0 0.35rem;
    border: 0;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-accent-link);
    font-size: 0.75rem;
    font-weight: 600;
    cursor: pointer;
    transition: color 0.15s ease, background-color 0.15s ease;

    @media (max-width: ${layoutBreakpoint.navCompact}px), (pointer: coarse) {
      min-height: ${control.lg}px;
      min-width: ${control.lg}px;
      padding: 0 0.5rem;
    }

    &:hover {
      color: var(--aq-accent-hover);
      background: var(--aq-accent-muted);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }
  }
`
