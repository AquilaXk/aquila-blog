import styled from "@emotion/styled"
import React, {
  ChangeEvent,
  InputHTMLAttributes,
  KeyboardEvent,
  Ref,
  useCallback,
  useRef,
} from "react"
import AppIcon from "src/components/icons/AppIcon"
import {
  FEED_SEARCH_FIELD_MIN_HEIGHT_PX,
  MOBILE_TOUCH_TARGET_MIN_PX,
  TOUCH_TOKEN_BUNDLE_REVISION,
} from "./feedUiTokens"
import { FEED_SEARCH_INPUT_ID } from "src/libs/navigation/feedFocus"

import { useLanguage } from "src/libs/language"

export { FEED_SEARCH_INPUT_ID } from "src/libs/navigation/feedFocus"

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  inputRef?: Ref<HTMLInputElement>
  onClear?: () => void
  hideClearButton?: boolean
}

const assignInputRef = (targetRef: Ref<HTMLInputElement> | undefined, node: HTMLInputElement | null) => {
  if (!targetRef) return
  if (typeof targetRef === "function") {
    targetRef(node)
  } else {
    (targetRef as React.MutableRefObject<HTMLInputElement | null>).current = node
  }
}

const SearchInput: React.FC<Props> = ({
  inputRef,
  onClear,
  hideClearButton = false,
  onKeyDown,
  ...props
}) => {
  const { t } = useLanguage()
  const inputId = props.id || FEED_SEARCH_INPUT_ID
  const localInputRef = useRef<HTMLInputElement | null>(null)
  const hasQueryValue =
    typeof props.value === "string"
      ? props.value.length > 0
      : typeof props.value === "number"
        ? String(props.value).length > 0
        : false
  const canClear = !hideClearButton && hasQueryValue && !props.disabled && !props.readOnly

  const setMergedRef = useCallback(
    (node: HTMLInputElement | null) => {
      localInputRef.current = node
      assignInputRef(inputRef, node)
    },
    [inputRef]
  )

  const handleClear = useCallback(() => {
    const input = localInputRef.current
    if (onClear) {
      onClear()
    } else if (input) {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
      valueSetter?.call(input, "")
      props.onChange?.({
        target: input,
        currentTarget: input,
      } as ChangeEvent<HTMLInputElement>)
    }
    input?.focus()
  }, [onClear, props])

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      onKeyDown?.(event)
      if (event.defaultPrevented || event.key !== "Escape") return
      if (hasQueryValue && !props.disabled && !props.readOnly) {
        event.preventDefault()
        handleClear()
        return
      }
      event.currentTarget.blur()
    },
    [handleClear, hasQueryValue, onKeyDown, props.disabled, props.readOnly]
  )

  return (
    <StyledWrapper data-touch-token-revision={TOUCH_TOKEN_BUNDLE_REVISION}>
      <div className="field">
        <span className="searchIcon" aria-hidden="true">
          <AppIcon name="search" />
        </span>
        <input
          id={inputId}
          ref={setMergedRef}
          className="mid"
          type="search"
          placeholder={t("searchPlaceholder")}
          aria-label={props["aria-label"] || t("searchInputAria")}
          {...props}
          onKeyDown={handleKeyDown}
        />
        {canClear ? (
          <button
            type="button"
            className="clearButton"
            aria-label={t("searchClearAria")}
            onClick={handleClear}
          >
            <AppIcon name="close" />
          </button>
        ) : null}
      </div>
    </StyledWrapper>
  )
}

export default SearchInput

const StyledWrapper = styled.div`
  min-width: 0;

  > .field {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    min-height: 36px;
    padding: 0 0.75rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-border-strong);
    background: var(--aq-surface);
    transition:
      border-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      box-shadow 150ms cubic-bezier(0.4, 0, 0.2, 1),
      background-color 150ms cubic-bezier(0.4, 0, 0.2, 1);

    .searchIcon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 auto;
      color: var(--aq-muted);
      width: 15px;
      height: 15px;
      transition: color 150ms ease;

      svg {
        width: 15px;
        height: 15px;
      }
    }
  }

  > .field > .mid {
    width: clamp(190px, 24vw, 276px);
    min-width: 0;
    min-height: ${FEED_SEARCH_FIELD_MIN_HEIGHT_PX}px;
    padding: 0;
    font-size: 0.875rem;
    font-weight: 500;
    line-height: 1.4;
    color: var(--aq-text);
    caret-color: var(--aq-accent);
    border: 0;
    outline: none;
    box-shadow: none;
    background: transparent;
    appearance: none;
    -webkit-appearance: none;

    &::placeholder {
      color: var(--aq-muted);
      opacity: 1;
      transition: opacity 120ms ease;
    }

    &:focus::placeholder {
      opacity: 0;
    }

    &::-webkit-search-decoration,
    &::-webkit-search-cancel-button,
    &::-webkit-search-results-button,
    &::-webkit-search-results-decoration {
      -webkit-appearance: none;
    }
  }

  > .field > .clearButton {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    min-width: ${MOBILE_TOUCH_TARGET_MIN_PX}px;
    min-height: ${MOBILE_TOUCH_TARGET_MIN_PX}px;
    margin: -5px -10px -5px 0;
    padding: 0;
    border: 0;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-muted);
    cursor: pointer;
    transition: color 150ms ease, background-color 150ms ease;

    &:hover {
      color: var(--aq-text);
      background: var(--aq-surface-subtle);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: -2px;
      box-shadow: inset 0 0 0 3px var(--aq-focus-halo);
      color: var(--aq-text);
    }

    svg {
      width: 15px;
      height: 15px;
    }
  }

  > .field:focus-within {
    border-color: var(--aq-accent);
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 0;
    box-shadow: 0 0 0 4px var(--aq-focus-halo);
    background: var(--aq-surface);

    .searchIcon {
      color: var(--aq-accent-link);
    }
  }

  @media (max-width: 820px), (pointer: coarse) {
    > .field {
      height: auto;
      min-height: ${MOBILE_TOUCH_TARGET_MIN_PX}px;
      padding: 0 0.625rem;
      border-radius: var(--aq-radius-xs);
    }

    > .field > .mid {
      min-height: ${MOBILE_TOUCH_TARGET_MIN_PX}px;
      padding: 0.34rem 0;
      font-size: 1rem;
      line-height: 1.45;
    }
  }

  @media (max-width: 768px) {
    flex: 1 1 0%;
    min-width: 0;

    > .field > .mid {
      width: 100%;
      flex: 1 1 0%;
    }
  }
`
