import styled from "@emotion/styled"
import { breakpoint, control } from "src/design-system/tokens"

export const StyledWrapper = styled.div`
  width: 100%;
  margin: 0 auto;
  padding: 0 0 4.5rem;
  color: var(--aq-text);

  .about-content {
    min-width: 0;
  }

  .authorHeader {
    padding: 1.5rem 0 2rem;
    border-bottom: 1px solid var(--aq-border);

    h1 {
      margin: 0;
      color: var(--aq-text);
      font-size: 1.875rem;
      line-height: 2.25rem;
      font-weight: 700;
      letter-spacing: -0.025em;
      text-wrap: balance;

      @media (min-width: ${breakpoint.sm}px) {
        font-size: 2.25rem;
        line-height: 2.5rem;
      }

      @media (min-width: ${breakpoint.md}px) {
        font-size: 3rem;
        line-height: 1.1;
      }
    }
  }

  .authorGrid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;

    @media (min-width: ${breakpoint.lg}px) {
      grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
      column-gap: 2.5rem;
    }
  }

  .authorProfileCol {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 2rem 0 1rem;
  }

  .authorAvatar {
    position: relative;
    width: 12rem;
    height: 12rem;
    border-radius: 9999px;
    overflow: hidden;
    background: var(--aq-surface-subtle);
    border: 1px solid var(--aq-border);
    box-shadow: var(--aq-elev-1);

    img {
      object-fit: cover;
      object-position: center 35%;
    }
  }

  .authorName {
    margin: 0;
    padding: 1.25rem 0 0.375rem;
    font-size: 1.5rem;
    line-height: 2rem;
    font-weight: 700;
    letter-spacing: -0.025em;
    color: var(--aq-text);
  }

  .authorRole,
  .authorCompany {
    color: var(--aq-muted);
    font-size: 0.875rem;
    line-height: 1.5rem;
  }

  .authorCompany {
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    color: var(--aq-accent-link);
    margin-top: 0.125rem;
  }

  .authorSocialRow {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.375rem;
    padding-top: 1.5rem;
  }

  .authorSocialLink {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: ${control.lg}px;
    min-height: ${control.lg}px;
    border-radius: var(--aq-radius-xs);
    border: 1px solid transparent;
    color: var(--aq-text-secondary);
    text-decoration: none;
    transition: color 150ms ease, background-color 150ms ease, border-color 150ms ease;

    &:hover {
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

  .authorContentCol {
    padding: 2rem 0;
    min-width: 0;
    display: grid;
    gap: 2.5rem;
    align-content: start;
  }

  .authorProse {
    h2 {
      margin: 0 0 0.75rem;
      font-size: 1.5rem;
      line-height: 1.35;
      font-weight: 700;
      letter-spacing: -0.025em;
      color: var(--aq-text);
      word-break: keep-all;
      text-wrap: balance;
    }

    p {
      margin: 0;
      max-width: 65ch;
      color: var(--aq-text-secondary);
      font-size: 1rem;
      line-height: 1.75;
      white-space: pre-line;
      overflow-wrap: anywhere;
      word-break: keep-all;
      text-wrap: pretty;
    }
  }

  .sectionBlock {
    padding-top: 1.75rem;
    border-top: 1px solid var(--aq-border);

    > h2 {
      margin: 0 0 1.25rem;
      font-size: 1.25rem;
      line-height: 1.75rem;
      font-weight: 700;
      letter-spacing: -0.025em;
      color: var(--aq-text);

      @media (min-width: ${breakpoint.sm}px) {
        font-size: 1.5rem;
        line-height: 2rem;
      }
    }
  }

  .projectCardGrid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;

    @media (min-width: ${breakpoint.md}px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .projectCard {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 1.5rem;
    border-radius: var(--aq-radius-md);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    transition:
      border-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      box-shadow 150ms cubic-bezier(0.4, 0, 0.2, 1);

    @media (hover: hover) {
      &:hover {
        border-color: var(--aq-accent-edge);
        box-shadow: var(--aq-elev-1);
      }
    }

    .projectCardBody {
      min-width: 0;
    }

    .projectCardRole {
      display: inline-block;
      margin-bottom: 0.5rem;
      font-family: var(--aq-font-mono);
      font-size: 0.75rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--aq-accent-link);
    }

    h3 {
      margin: 0 0 0.625rem;
      font-size: 1.125rem;
      line-height: 1.625rem;
      font-weight: 700;
      letter-spacing: -0.025em;
      color: var(--aq-text);

      @media (min-width: ${breakpoint.sm}px) {
        font-size: 1.25rem;
        line-height: 1.75rem;
      }

      a {
        color: inherit;
        text-decoration: none;
        transition: color 150ms ease;

        &:hover {
          color: var(--aq-accent-link);
        }
      }
    }

    p {
      margin: 0 0 1rem;
      color: var(--aq-muted);
      font-size: 0.875rem;
      line-height: 1.625;
      overflow-wrap: anywhere;
      word-break: keep-all;
    }

    .projectCardMore {
      display: inline-flex;
      align-items: center;
      min-height: 36px;
      color: var(--aq-accent-link);
      font-size: 0.875rem;
      line-height: 1.25rem;
      font-weight: 600;
      text-decoration: none;

      &:hover {
        text-decoration: underline;
        text-underline-offset: 3px;
      }

      &:focus-visible {
        outline: 1px solid var(--aq-focus-ring);
        outline-offset: 2px;
        border-radius: var(--aq-radius-xs);
      }

      @media (pointer: coarse) {
        min-height: ${control.lg}px;
        min-width: ${control.lg}px;
      }
    }
  }

  .proseList {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 0.875rem;
  }

  .proseListItem {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.375rem 0.75rem;
    font-size: 1rem;
    line-height: 1.65;
    color: var(--aq-text-secondary);
  }

  .proseListMeta {
    display: inline-flex;
    align-items: center;
    padding: 0.125rem 0.5rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-accent-edge);
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
`
