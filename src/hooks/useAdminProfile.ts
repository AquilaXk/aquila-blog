import { QueryClient, useQuery } from "src/libs/react-query"
import { queryKey } from "src/constants/queryKey"
import type { AdminProfile } from "src/types/adminProfile"

export type { AdminProfile } from "src/types/adminProfile"

export const setAdminProfileCache = (queryClient: QueryClient, profile: AdminProfile | null) => {
  queryClient.setQueryData(queryKey.adminProfile(), profile)
}

export const useAdminProfile = (
  initialProfile: AdminProfile | null = null
): AdminProfile | null => {
  const { data } = useQuery<AdminProfile | null>({
    queryKey: queryKey.adminProfile(),
    queryFn: () => initialProfile,
    enabled: false,
    initialData: initialProfile ?? undefined,
  })
  return initialProfile ?? data ?? null
}
