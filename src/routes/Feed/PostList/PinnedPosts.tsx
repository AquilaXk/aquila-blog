import PostCard from "src/routes/Feed/PostList/PostCard"
import React, { memo } from "react"
import styled from "@emotion/styled"
import { typeScale } from "src/design-system/tokens"
import { TPost } from "src/types"
import { useLanguage } from "src/libs/language"

type Props = {
  posts: TPost[]
}

const PinnedPosts: React.FC<Props> = ({ posts }) => {
  const { t } = useLanguage()
  if (posts.length === 0) return null

  return (
    <StyledWrapper>
      <div className="wrapper">
        <h2 className="header">{t("pinnedPostsHeader")}</h2>
      </div>
      <div className="list">
        {posts.map((post) => (
          <PostCard key={post.id} data={post} layout="pinned" />
        ))}
      </div>
    </StyledWrapper>
  )
}

export default memo(PinnedPosts)

const StyledWrapper = styled.div`
  position: relative;
  margin-bottom: 1.5rem;

  .wrapper {
    display: flex;
    margin-bottom: 1rem;
    padding-bottom: 0.5rem;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid var(--aq-border);
  }

  .header {
    display: flex;
    margin: 0.5rem 0 0;
    gap: 0.375rem;
    align-items: center;
    color: var(--aq-text);
    font-size: ${typeScale.cardTitle.size};
    line-height: ${typeScale.cardTitle.line};
    font-weight: ${typeScale.cardTitle.weight};
    letter-spacing: -0.025em;
  }

  .list {
    display: grid;
    gap: 1rem;
    margin: 0.75rem 0 0;
  }
`
