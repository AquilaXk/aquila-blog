export type CanonicalPostPathTarget =
  | string
  | number
  | {
      id: string | number
      slug?: string | null
    }

const normSeg = (v: string | number | null | undefined) =>
  typeof v === "string"
    ? v.trim()
    : typeof v === "number" && Number.isFinite(v)
      ? String(v)
      : ""

export const toCanonicalPostPath = (
  target: CanonicalPostPathTarget,
  explicitSlug?: string | null
): string => {
  const seg =
    typeof target === "object" && target !== null
      ? normSeg(target.slug) || normSeg(target.id)
      : normSeg(explicitSlug) || normSeg(target)
  return seg ? `/posts/${encodeURIComponent(seg)}` : "/posts"
}
