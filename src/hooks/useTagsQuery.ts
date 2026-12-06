import { useQuery } from "@tanstack/react-query"
import { queryKey } from "src/constants/queryKey"
import { getStaticTagCounts } from "src/libs/staticContent/staticSearchClient"

type TagEntry = [string, number]

type TagsQueryData = {
  tagCounts: Record<string, number>
  tagEntries: TagEntry[]
  totalCount: number
}

const KO_COLLATOR = new Intl.Collator("ko")

const toTagsQueryData = (tagCounts: Record<string, number>): TagsQueryData => {
  const tagEntries = Object.entries(tagCounts).sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1]
    return KO_COLLATOR.compare(a[0], b[0])
  })

  return {
    tagCounts,
    tagEntries,
    totalCount: tagEntries.reduce((sum, [, count]) => sum + count, 0),
  }
}

const EMPTY_TAGS_QUERY_DATA: TagsQueryData = {
  tagCounts: {},
  tagEntries: [],
  totalCount: 0,
}

export const useTagsQuery = () => {
  const { data } = useQuery({
    queryKey: queryKey.tags(),
    queryFn: ({ signal }) => getStaticTagCounts(signal),
    select: toTagsQueryData,
    staleTime: Infinity,
    retry: 1,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
  })

  return data ?? EMPTY_TAGS_QUERY_DATA
}
