import styled from "@emotion/styled"
import { control, overlayScrim } from "src/design-system/tokens"
import { zIndexes } from "src/styles/zIndexes"

export const MobileMenuLayer = styled.div`
  position: fixed;
  inset: 0;
  z-index: ${zIndexes.mobileNavOverlay};
  pointer-events: none;
`

export const MobileMenuBackdrop = styled.div`
  position: fixed;
  inset: 0;
  z-index: ${zIndexes.mobileNavOverlay};
  background: ${overlayScrim.mobileNavBackdrop};
  pointer-events: auto;
`

export const MobileMenuPanel = styled.div`
  position: fixed;
  top: 0;
  right: 0;
  left: auto;
  z-index: ${zIndexes.mobileNavOverlay + 1};
  height: 100%;
  height: 100svh;
  width: min(20rem, 84dvw, calc(100dvw - 24px));
  background: var(--aq-surface);
  color: var(--aq-text);
  border-left: 1px solid var(--aq-border);
  box-shadow: var(--aq-elev-2);
  pointer-events: auto;
  overflow: hidden;

  .mobileNavClose {
    position: fixed;
    top: calc(0.75rem + env(safe-area-inset-top, 0px));
    right: max(1rem, env(safe-area-inset-right, 0px));
    z-index: ${zIndexes.mobileNavOverlay + 2};
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: ${control.lg}px;
    min-height: ${control.lg}px;
    padding: 0.5rem;
    border: 1px solid transparent;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-text-secondary);
    cursor: pointer;
    transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;

    &:hover {
      color: var(--aq-text);
      background: var(--aq-surface-subtle);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    svg {
      width: 1.25rem;
      height: 1.25rem;
    }
  }

  .mobileNavList {
    margin-top: calc(3.75rem + env(safe-area-inset-top, 0px));
    display: flex;
    height: calc(100% - 3.75rem);
    flex-direction: column;
    align-items: stretch;
    gap: 0.375rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.75rem 1.25rem 3rem;
    text-align: left;
  }

  .mobileNavList a,
  .mobileNavList button {
    display: inline-flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    min-height: ${control.lg}px;
    padding: 0.625rem 0.875rem;
    border: 1px solid transparent;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-text-secondary);
    font-size: 1.125rem;
    line-height: 1.5;
    font-weight: 600;
    letter-spacing: -0.01em;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;

    @media (hover: hover) {
      &:hover {
        color: var(--aq-text);
        background: var(--aq-surface-subtle);
      }
    }

    &[aria-current="page"] {
      color: var(--aq-accent-link);
      background: var(--aq-accent-muted);
      border-color: var(--aq-accent-edge);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }
  }

  .mobileNavDivider {
    width: 100%;
    height: 1px;
    margin: 0.625rem 0;
    background: var(--aq-border);
  }

  .mobileNavList button[data-ui="mobile-nav-search"],
  .mobileNavList button.mobileLangToggleBtn {
    font-size: 1rem;
    line-height: 1.5;
    font-weight: 500;
    border-color: var(--aq-border);
    background: var(--aq-surface-subtle);
    color: var(--aq-text);

    &:hover {
      border-color: var(--aq-accent-edge);
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link);
    }

    svg {
      width: 18px;
      height: 18px;
      flex-shrink: 0;
    }
  }
`
