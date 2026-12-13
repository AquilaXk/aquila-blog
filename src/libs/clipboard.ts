import { type ClipboardCopyStatus, copyTextWithClipboardApi } from "./clipboardApi"

export { type ClipboardCopyStatus, copyTextWithClipboardApi }

export type CopyTextOptions = {
  allowExecCommandFallback?: boolean
}

const copyViaExecCommand = (text: string): boolean => {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return false
  }
  try {
    const textarea = document.createElement("textarea")
    textarea.value = text
    textarea.setAttribute("readonly", "")
    textarea.style.position = "fixed"
    textarea.style.top = "-9999px"
    textarea.style.left = "-9999px"
    textarea.style.opacity = "0"
    document.body.appendChild(textarea)
    textarea.focus()
    textarea.select()
    const copied = document.execCommand("copy")
    document.body.removeChild(textarea)
    return copied
  } catch {
    return false
  }
}

export const copyTextWithClipboardStatus = async (
  text: string,
  { allowExecCommandFallback = true }: CopyTextOptions = {}
): Promise<ClipboardCopyStatus> => {
  const apiStatus = await copyTextWithClipboardApi(text)
  if (apiStatus === "copied" || !allowExecCommandFallback) {
    return apiStatus
  }

  return copyViaExecCommand(text) ? "copied" : "failed"
}

export const copyTextToClipboard = async (
  text: string,
  options?: CopyTextOptions
): Promise<boolean> => (await copyTextWithClipboardStatus(text, options)) === "copied"
