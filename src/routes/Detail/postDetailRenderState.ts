export type PostDetailRenderState = "not_found" | "ready"

export type PostDetailRenderStateInput = {
  isNotFound: boolean
  hasPost: boolean
}

export const resolvePostDetailRenderState = ({
  isNotFound,
  hasPost,
}: PostDetailRenderStateInput): PostDetailRenderState => {
  if (isNotFound || !hasPost) return "not_found"
  return "ready"
}
