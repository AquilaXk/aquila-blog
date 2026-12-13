/**
 * Scoped modal styles for Mermaid syntax highlighting, interactive minimap,
 * Space+drag pan states, and Code tab header controls.
 * Uses AquilaLog light design tokens (`--aq-*`, `colors.light.*`, `boxShadowColor.*`).
 */
import { boxShadowColor } from "src/design-system/tokens"
import { colors } from "src/styles/colors"

export const buildMermaidOverlayFeatureCss = (): string => `
.aq-mermaid-modal-stage[data-space-pan="true"] {
  cursor: grab;
}

.aq-mermaid-modal-stage[data-space-pan="true"][data-panning="true"] {
  cursor: grabbing;
}

.aq-mermaid-minimap {
  position: absolute;
  top: 0.9rem;
  right: 0.9rem;
  z-index: 4;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid var(--aq-border);
  background: color-mix(in srgb, var(--aq-surface) 95%, transparent);
  box-shadow: 0 6px 20px ${boxShadowColor.cardFloating};
}

.aq-mermaid-minimap[hidden] {
  display: none;
}

.aq-mermaid-minimap-canvas {
  position: relative;
  width: 168px;
  height: 108px;
  border-radius: 6px;
  border: 1px solid var(--aq-border);
  background-color: var(--aq-surface-subtle);
  background-image: radial-gradient(
    color-mix(in srgb, var(--aq-border-strong) 45%, transparent) 1px,
    transparent 1px
  );
  background-size: 10px 10px;
  overflow: hidden;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}

.aq-mermaid-minimap-canvas[data-scrubbing="true"] {
  cursor: grabbing;
}

.aq-mermaid-minimap-img {
  position: absolute;
  inset: 8px;
  width: calc(100% - 16px);
  height: calc(100% - 16px);
  object-fit: contain;
  pointer-events: none;
  user-select: none;
  opacity: 0.86;
}

.aq-mermaid-minimap-viewport {
  position: absolute;
  border-radius: 4px;
  border: 1.5px solid var(--aq-accent);
  background: color-mix(in srgb, var(--aq-accent) 14%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--aq-surface) 80%, transparent);
  pointer-events: none;
}

.aq-mermaid-minimap-toggle[aria-pressed="true"] {
  background: var(--aq-accent-muted);
  color: var(--aq-accent-link);
}

.aq-mermaid-source-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.aq-mermaid-source-info {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.aq-mermaid-source-lang {
  font-family: var(--aq-font-mono);
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--aq-text-secondary);
}

.aq-mermaid-source-count {
  display: inline-flex;
  align-items: center;
  padding: 0.12rem 0.45rem;
  border-radius: 999px;
  border: 1px solid var(--aq-border);
  background: var(--aq-surface-subtle);
  color: var(--aq-muted);
  font-family: var(--aq-font-mono);
  font-size: 0.75rem;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.aq-mermaid-source-wrap-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.3rem;
  min-height: 30px;
  padding: 0 0.55rem;
  border-radius: 6px;
  border: 1px solid var(--aq-border);
  background: var(--aq-surface);
  color: var(--aq-text-secondary);
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.aq-mermaid-source-wrap-btn svg {
  width: 14px;
  height: 14px;
  display: block;
  pointer-events: none;
}

.aq-mermaid-source-wrap-btn[aria-pressed="true"] {
  background: var(--aq-accent-muted);
  border-color: var(--aq-accent-link);
  color: var(--aq-accent-link);
}

.aq-mermaid-source-wrap-btn:focus-visible {
  outline: 2px solid var(--aq-focus-ring);
  outline-offset: 2px;
}

.aq-mermaid-source-pre[data-wrap="true"] .aq-mermaid-source-line {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.aq-mermaid-source-line {
  border-radius: 4px;
  padding-right: 0.5rem;
}

.aq-mmd-tok-keyword {
  color: ${colors.light.indigo11};
  font-weight: 600;
}

.aq-mmd-tok-directive {
  color: ${colors.light.blue11};
  font-weight: 600;
}

.aq-mmd-tok-comment {
  color: ${colors.light.gray10};
  font-style: italic;
}

.aq-mmd-tok-string {
  color: ${colors.light.green11};
}

.aq-mmd-tok-arrow {
  color: ${colors.light.orange11};
  font-weight: 600;
}

.aq-mmd-tok-bracket {
  color: ${colors.light.blue11};
}

.aq-mmd-tok-number {
  color: ${colors.light.red11};
}

.aq-mmd-tok-property {
  color: ${colors.light.indigo10};
}

@media (hover: hover) {
  .aq-mermaid-source-wrap-btn:hover {
    background: var(--aq-surface-subtle);
    border-color: var(--aq-border-strong);
    color: var(--aq-text);
  }

  .aq-mermaid-source-line:hover {
    background: color-mix(in srgb, var(--aq-accent-muted) 55%, transparent);
  }
}

@media (max-width: 768px) {
  .aq-mermaid-minimap {
    top: 0.65rem;
    right: 0.65rem;
  }

  .aq-mermaid-minimap-canvas {
    width: 132px;
    height: 84px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .aq-mermaid-source-wrap-btn {
    transition: none;
  }
}
`
