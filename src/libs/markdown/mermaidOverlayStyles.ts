/**
 * Lazily injected scoped stylesheet for the interactive Mermaid modal viewer.
 * Keeps `/posts/[id]` initial JS/CSS bundle lean by loading only when a diagram is expanded.
 */
import { boxShadowColor, overlayScrim } from "src/design-system/tokens"
import { buildMermaidOverlayFeatureCss } from "./mermaidOverlayFeatureStyles"

export const MERMAID_OVERLAY_STYLE_ID = "aq-mermaid-overlay-styles"

export const buildMermaidOverlayCss = (): string => `
dialog.aq-mermaid-dialog {
  margin: auto;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--aq-text);
  max-width: none;
  max-height: none;
  overflow: visible;
}

dialog.aq-mermaid-dialog[open] {
  display: grid;
  place-items: center;
  width: min(96vw, 1440px);
  height: min(92dvh, 960px);
}

dialog.aq-mermaid-dialog:modal {
  overscroll-behavior: contain;
}

dialog.aq-mermaid-dialog::backdrop {
  background: ${overlayScrim.diagram};
  overflow: hidden;
  overscroll-behavior: contain;
}

.aq-mermaid-dialog-fallback {
  position: fixed;
  inset: 0;
  background: ${overlayScrim.diagram};
  display: grid;
  place-items: center;
  padding:
    max(0.75rem, env(safe-area-inset-top, 0px))
    max(0.75rem, env(safe-area-inset-right, 0px))
    max(0.75rem, env(safe-area-inset-bottom, 0px))
    max(0.75rem, env(safe-area-inset-left, 0px));
}

.aq-mermaid-dialog-panel {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--aq-radius-sm, 12px);
  border: 1px solid var(--aq-border);
  background: var(--aq-surface);
  color: var(--aq-text);
  box-shadow: var(--aq-elev-2, 0 24px 64px ${boxShadowColor.modalStrong});
}

.aq-mermaid-dialog-fallback .aq-mermaid-dialog-panel {
  width: min(96vw, 1440px);
  height: min(92dvh, 960px);
}

.aq-mermaid-dialog-panel:fullscreen,
.aq-mermaid-dialog-panel[data-fullscreen="true"] {
  width: 100vw;
  height: 100dvh;
  max-width: 100vw;
  max-height: 100dvh;
  border-radius: 0;
  border: 0;
}

.aq-mermaid-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.55rem 0.85rem;
  background: var(--aq-surface-subtle);
  border-bottom: 1px solid var(--aq-border);
  flex-shrink: 0;
}

.aq-mermaid-modal-meta {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
}

.aq-mermaid-modal-type {
  display: inline-flex;
  align-items: center;
  padding: 0.2rem 0.55rem;
  border-radius: var(--aq-radius-xs, 2.4px);
  border: 1px solid var(--aq-accent-edge, var(--aq-border));
  background: var(--aq-accent-muted);
  color: var(--aq-accent-link);
  font-family: var(--aq-font-mono);
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  white-space: nowrap;
}

.aq-mermaid-mode-tabs {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: var(--aq-radius-xs, 2.4px);
  border: 1px solid var(--aq-border);
  background: var(--aq-surface);
  gap: 2px;
}

.aq-mermaid-mode-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.32rem;
  min-height: 30px;
  padding: 0 0.62rem;
  border: 0;
  border-radius: var(--aq-radius-xs, 2.4px);
  background: transparent;
  color: var(--aq-text-secondary);
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.aq-mermaid-mode-tab svg {
  width: 14px;
  height: 14px;
  display: block;
  pointer-events: none;
}

.aq-mermaid-mode-tab[aria-selected="true"] {
  background: var(--aq-accent-muted);
  color: var(--aq-accent-link);
}

.aq-mermaid-modal-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 0.32rem;
}

.aq-mermaid-modal-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  min-width: 34px;
  min-height: 34px;
  padding: 0 0.6rem;
  border-radius: var(--aq-radius-xs, 2.4px);
  border: 1px solid var(--aq-border);
  background: var(--aq-surface);
  color: var(--aq-text);
  font-size: 0.75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease,
    transform 0.1s ease;
}

.aq-mermaid-modal-btn[data-icon-only="true"] {
  padding: 0;
  width: 34px;
}

.aq-mermaid-modal-btn svg {
  width: 15px;
  height: 15px;
  display: block;
  pointer-events: none;
}

.aq-mermaid-modal-btn:active:not(:disabled) {
  transform: scale(0.96);
}

.aq-mermaid-modal-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.aq-mermaid-modal-btn[data-feedback="success"] {
  color: var(--aq-accent-link);
  background: var(--aq-accent-muted);
  border-color: var(--aq-accent-link);
}

.aq-mermaid-modal-btn:focus-visible,
.aq-mermaid-mode-tab:focus-visible,
.aq-mermaid-hud-btn:focus-visible {
  outline: 2px solid var(--aq-focus-ring);
  outline-offset: 2px;
}

.aq-mermaid-modal-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  overflow: hidden;
  background: var(--aq-surface);
}

.aq-mermaid-modal-stage {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.75rem;
  background-color: var(--aq-surface);
  background-image: radial-gradient(
    color-mix(in srgb, var(--aq-accent-edge, var(--aq-border-strong)) 55%, transparent) 1px,
    transparent 1px
  );
  background-size: 18px 18px;
  touch-action: none;
  user-select: none;
  cursor: grab;
}

.aq-mermaid-modal-stage[data-panning="true"] {
  cursor: grabbing;
}

.aq-mermaid-modal-canvas {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  will-change: transform;
  transform-origin: center center;
}

.aq-mermaid-modal-canvas > svg,
.aq-mermaid-modal-canvas > svg foreignObject {
  overflow: visible;
  word-break: normal;
  overflow-wrap: normal;
  line-height: normal;
}

.aq-mermaid-modal-canvas > svg { display: block; background: transparent; }

.aq-mermaid-modal-canvas > svg .nodeLabel,
.aq-mermaid-modal-canvas > svg .edgeLabel,
.aq-mermaid-modal-canvas > svg .cluster-label {
  overflow: visible;
  word-break: normal;
  overflow-wrap: normal;
}

.aq-mermaid-modal-canvas > svg foreignObject p {
  margin: 0; font-size: inherit; line-height: inherit; white-space: inherit; text-wrap: inherit; word-break: normal; overflow-wrap: normal;
}

.aq-mermaid-zoom-hud {
  position: absolute;
  left: 0.9rem;
  bottom: 0.9rem;
  z-index: 4;
  display: inline-flex;
  align-items: center;
  width: max-content;
  max-width: calc(100vw - 1.5rem);
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  border: 1px solid var(--aq-border);
  background: color-mix(in srgb, var(--aq-surface) 95%, transparent);
  box-shadow: 0 6px 20px ${boxShadowColor.cardFloating};
}

.aq-mermaid-hud-sep {
  width: 1px;
  height: 18px;
  margin: 0 2px;
  background: var(--aq-border);
  flex-shrink: 0;
}

.aq-mermaid-hud-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  min-width: 32px;
  height: 32px;
  padding: 0 0.45rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--aq-text);
  font-size: 0.75rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.aq-mermaid-hud-btn svg {
  width: 15px;
  height: 15px;
  display: block;
  pointer-events: none;
}

.aq-mermaid-hud-btn:disabled {
  opacity: 0.36;
  cursor: not-allowed;
}

.aq-mermaid-zoom-readout {
  min-width: 54px;
  text-align: center;
}

.aq-mermaid-pan-pad {
  position: absolute;
  right: 0.9rem;
  bottom: 0.9rem;
  z-index: 4;
  display: grid;
  grid-template-columns: repeat(3, 30px);
  grid-template-rows: repeat(3, 30px);
  gap: 2px;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid var(--aq-border);
  background: color-mix(in srgb, var(--aq-surface) 95%, transparent);
  box-shadow: 0 6px 20px ${boxShadowColor.cardFloating};
}

.aq-mermaid-pan-pad .aq-mermaid-hud-btn {
  min-width: 30px;
  width: 30px;
  height: 30px;
  padding: 0;
}

.aq-mermaid-pan-up {
  grid-column: 2;
  grid-row: 1;
}

.aq-mermaid-pan-left {
  grid-column: 1;
  grid-row: 2;
}

.aq-mermaid-pan-center {
  grid-column: 2;
  grid-row: 2;
}

.aq-mermaid-pan-right {
  grid-column: 3;
  grid-row: 2;
}

.aq-mermaid-pan-down {
  grid-column: 2;
  grid-row: 3;
}

.aq-mermaid-modal-hint {
  position: absolute;
  bottom: 0.95rem;
  left: 50%;
  transform: translateX(-50%);
  z-index: 3;
  padding: 0.26rem 0.7rem;
  border-radius: 999px;
  border: 1px solid var(--aq-border);
  background: color-mix(in srgb, var(--aq-surface-subtle) 94%, transparent);
  color: var(--aq-text-secondary);
  font-size: 0.75rem;
  line-height: 1.35;
  pointer-events: none;
  white-space: nowrap;
  opacity: 0.92;
  transition: opacity 0.25s ease;
}

.aq-mermaid-modal-hint[data-interacted="true"] {
  opacity: 0.48;
}

.aq-mermaid-source-view {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 1.15rem 1.25rem;
  background: var(--aq-surface);
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.aq-mermaid-source-view[hidden],
.aq-mermaid-modal-stage[hidden] {
  display: none;
}

.aq-mermaid-source-pre {
  margin: 0;
  padding: 1rem 1.1rem;
  border-radius: 10px;
  border: 1px solid var(--aq-border);
  background: var(--aq-surface-subtle);
  color: var(--aq-text);
  font-family: var(--aq-font-mono);
  font-size: 0.875rem;
  line-height: 1.65;
  overflow-x: auto;
  tab-size: 2;
  counter-reset: aq-mmd-line;
}

.aq-mermaid-source-line {
  display: block;
  min-height: 1.65em;
  white-space: pre;
}

.aq-mermaid-source-line::before {
  counter-increment: aq-mmd-line;
  content: counter(aq-mmd-line);
  display: inline-block;
  width: 2.5rem;
  margin-right: 1rem;
  text-align: right;
  color: var(--aq-muted);
  user-select: none;
  font-variant-numeric: tabular-nums;
}

.aq-mermaid-modal-live {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (hover: hover) {
  .aq-mermaid-modal-btn:hover:not(:disabled) {
    background: var(--aq-surface-subtle);
    border-color: var(--aq-border-strong);
  }

  .aq-mermaid-mode-tab:hover:not([aria-selected="true"]) {
    color: var(--aq-text);
    background: var(--aq-surface-subtle);
  }

  .aq-mermaid-hud-btn:hover:not(:disabled) {
    background: var(--aq-surface-subtle);
    color: var(--aq-text);
  }
}

@media (max-width: 1100px) {
  .aq-mermaid-modal-hint {
    display: none;
  }
}

@media (max-width: 768px) {
  dialog.aq-mermaid-dialog[open] {
    width: 100vw;
    height: 100dvh;
  }

  .aq-mermaid-dialog-fallback {
    padding: 0;
  }

  .aq-mermaid-dialog-fallback .aq-mermaid-dialog-panel {
    width: 100vw;
    height: 100dvh;
  }

  .aq-mermaid-dialog-panel {
    border-radius: 0;
    border: 0;
  }

  .aq-mermaid-modal-stage {
    padding: 0.75rem;
  }

  .aq-mermaid-modal-header {
    padding:
      max(0.5rem, env(safe-area-inset-top, 0px))
      max(0.65rem, env(safe-area-inset-right, 0px))
      0.5rem
      max(0.65rem, env(safe-area-inset-left, 0px));
  }

  .aq-mermaid-modal-btn {
    min-width: 40px;
    min-height: 40px;
  }

  .aq-mermaid-modal-btn[data-icon-only="true"] {
    width: 40px;
  }

  .aq-mermaid-modal-btn-label {
    display: none;
  }

  .aq-mermaid-hud-btn {
    min-width: 38px;
    height: 38px;
  }

  .aq-mermaid-pan-pad {
    display: none;
  }

  .aq-mermaid-modal-hint {
    display: none;
  }

  .aq-mermaid-zoom-hud {
    left: 50%;
    transform: translateX(-50%);
    bottom: max(0.75rem, env(safe-area-inset-bottom, 0px));
  }
}

@media (prefers-reduced-motion: reduce) {
  .aq-mermaid-modal-btn,
  .aq-mermaid-mode-tab,
  .aq-mermaid-hud-btn,
  .aq-mermaid-modal-hint {
    transition: none;
  }
}
${buildMermaidOverlayFeatureCss()}
`

export const ensureMermaidOverlayStyles = (doc?: Document | null): void => {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : null)
  if (!targetDoc || typeof targetDoc.createElement !== "function") return
  if (typeof targetDoc.getElementById === "function" && targetDoc.getElementById(MERMAID_OVERLAY_STYLE_ID)) {
    return
  }
  const head = targetDoc.head ?? targetDoc.documentElement
  if (!head || typeof head.appendChild !== "function") return
  const styleEl = targetDoc.createElement("style")
  styleEl.id = MERMAID_OVERLAY_STYLE_ID
  styleEl.textContent = buildMermaidOverlayCss()
  head.appendChild(styleEl)
}
