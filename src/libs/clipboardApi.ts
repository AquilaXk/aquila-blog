export type ClipboardCopyStatus = "copied" | "unavailable" | "failed"

export const copyTextWithClipboardApi = async (text: string): Promise<ClipboardCopyStatus> => {
  const hasClipboardApi =
    typeof navigator !== "undefined" &&
    Boolean(navigator.clipboard) &&
    typeof navigator.clipboard.writeText === "function"

  if (!hasClipboardApi) {
    return "unavailable"
  }

  try {
    await navigator.clipboard.writeText(text)
    return "copied"
  } catch {
    return "failed"
  }
}
