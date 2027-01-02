import { css } from "@emotion/react"

/** Shared focus-visible ring using FileFairy violet outline + 4px halo tokens. */
export const focusVisibleRing = css`
  &:focus-visible {
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 0;
    box-shadow: 0 0 0 4px var(--aq-focus-halo);
  }

  &:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
`
