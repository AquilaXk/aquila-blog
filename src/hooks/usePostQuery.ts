import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/router"
import { queryKey } from "src/constants/queryKey"
import type { PostDetail } from "src/types"

const normalizePostRouteSegment = (rawSegment: string): string => {
  const trimmed = rawSegment.trim()
  if (!trimmed) return ""
  try {
    return decodeURIComponent(trimmed).trim().normalize("NFC")
  } catch {
    return trimmed.normalize("NFC")
  }
}

const extractPostRouteParamFromAsPath = (asPath: string): string => {
  const pathname = asPath.split(/[?#]/, 1)[0] || ""
  const canonicalMatch = pathname.match(/^\/posts\/([^/?#]+)(?:\/)?$/)
  if (!canonicalMatch?.[1]) return ""
  return normalizePostRouteSegment(canonicalMatch[1])
}

export const resolvePostQueryData = (
  post: PostDetail | null | undefined,
  _isRefetchError: boolean
): PostDetail | null | undefined => post

const usePostQuery = (initialPost?: PostDetail | null) => {
  const router = useRouter()
  const queryClient = useQueryClient()
  const routeId =
    typeof router.query.id === "string"
      ? normalizePostRouteSegment(router.query.id)
      : extractPostRouteParamFromAsPath(router.asPath || "")
  const effectiveKeyId = routeId || initialPost?.slug || initialPost?.id || ""
  const hasRouteId = effectiveKeyId.length > 0
  const cachedPost = hasRouteId
    ? queryClient.getQueryData<PostDetail | null>(queryKey.post(effectiveKeyId))
    : undefined
  const seededPost = initialPost ?? cachedPost

  const query = useQuery<PostDetail | null>({
    queryKey: queryKey.post(effectiveKeyId),
    queryFn: async () => seededPost ?? null,
    enabled: false,
    initialData: seededPost ?? undefined,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })

  const post = initialPost ?? query.data ?? undefined

  return {
    post,
    isLoading: false,
    isNotFound: hasRouteId && !post,
    isError: false,
    isPending: false,
    refetch: query.refetch,
  }
}

export default usePostQuery
