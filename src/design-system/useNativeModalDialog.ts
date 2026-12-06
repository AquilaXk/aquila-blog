/**
 * 참조 구현:
 * - web.dev / GoogleChrome modern-web-guidance: dialog, light-dismiss-a-dialog,
 *   prevent-page-scroll-under-modal-dialog (Apache-2.0)
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

export type NativeModalDialogOptions = {
  open: boolean
  dialogRef: RefObject<HTMLDialogElement | null>
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}

const isPointOutsideRect = (
  clientX: number,
  clientY: number,
  rect: DOMRect | undefined
): boolean => {
  if (!rect || (rect.width === 0 && rect.height === 0)) return false
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  )
}

export const shouldForwardNativeDialogProp = (prop: string): boolean =>
  prop === "closedby" || (!prop.startsWith("$") && prop !== "as" && prop !== "theme")

export const requestNativeDialogClose = (
  dialog: HTMLDialogElement | null,
  onClose: () => void
) => {
  if (dialog?.open && typeof dialog.close === "function") {
    dialog.close()
    return
  }
  onClose()
}

export const useNativeModalDialog = ({
  open,
  dialogRef,
  onClose,
  returnFocusRef,
}: NativeModalDialogOptions) => {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useIsomorphicLayoutEffect(() => {
    if (!open) return
    const dialog = dialogRef.current
    if (!dialog) return

    let suppressCloseCallback = false
    let pointerDownOutside = false
    const dialogWithClosedBy = dialog as HTMLDialogElement & { closedBy?: string }
    const supportsNativeClosedBy =
      typeof HTMLDialogElement !== "undefined" &&
      "closedBy" in dialogWithClosedBy &&
      dialogWithClosedBy.closedBy === "any"

    const restoreExplicitFocusIfNeeded = () => {
      const target = returnFocusRef?.current
      if (!target || !target.isConnected) return
      window.requestAnimationFrame(() => {
        if (target.isConnected) {
          target.focus({ preventScroll: true })
        }
      })
    }

    const handleClose = () => {
      dialog.returnValue = ""
      if (suppressCloseCallback) return
      restoreExplicitFocusIfNeeded()
      onCloseRef.current()
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (supportsNativeClosedBy || event.button !== 0 || event.target !== dialog) {
        pointerDownOutside = false
        return
      }
      pointerDownOutside = isPointOutsideRect(
        event.clientX,
        event.clientY,
        dialog.getBoundingClientRect?.()
      )
    }

    const handlePointerUp = (event: PointerEvent) => {
      const wasOutside = pointerDownOutside
      pointerDownOutside = false
      if (supportsNativeClosedBy || !wasOutside || event.target !== dialog) return
      if (
        !isPointOutsideRect(
          event.clientX,
          event.clientY,
          dialog.getBoundingClientRect?.()
        )
      ) {
        return
      }
      requestNativeDialogClose(dialog, onCloseRef.current)
    }

    dialog.addEventListener("close", handleClose)
    if (!supportsNativeClosedBy) {
      dialog.addEventListener("pointerdown", handlePointerDown)
      dialog.addEventListener("pointerup", handlePointerUp)
    }

    if (!dialog.open && typeof dialog.showModal === "function") {
      dialog.showModal()
    }

    return () => {
      suppressCloseCallback = true
      dialog.removeEventListener("close", handleClose)
      if (!supportsNativeClosedBy) {
        dialog.removeEventListener("pointerdown", handlePointerDown)
        dialog.removeEventListener("pointerup", handlePointerUp)
      }
      if (dialog.open && typeof dialog.close === "function") {
        dialog.close()
      }
      restoreExplicitFocusIfNeeded()
    }
  }, [dialogRef, open, returnFocusRef])
}
