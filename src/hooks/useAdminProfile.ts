import { QueryClient, useQueryClient } from "@tanstack/react-query"
import { queryKey } from "src/constants/queryKey"
import type { AdminProfile } from "src/types/adminProfile"

export type { AdminProfile } from "src/types/adminProfile"

type UseAdminProfileOptions = {
  enabled?: boolean
  refetchOnMount?: boolean
  staleTimeMs?: number
}

export const setAdminProfileCache = (queryClient: QueryClient, profile: AdminProfile | null) => {
  queryClient.setQueryData(queryKey.adminProfile(), profile)
}

export const useAdminProfile = (
  initialProfile: AdminProfile | null = null,
  _options: UseAdminProfileOptions = {}
): AdminProfile | null => {
  const queryClient = useQueryClient()
  const cachedProfile = queryClient.getQueryData<AdminProfile | null>(queryKey.adminProfile())
  if (initialProfile != null) return initialProfile
  return cachedProfile ?? null
}
