import { NextPage } from "next"
import { AppProps } from "next/app"
import { EmotionCache } from "@emotion/cache"
import { ReactElement, ReactNode } from "react"

export type NextPageWithLayout<PageProps = {}> = NextPage<PageProps> & {
  getLayout?: (page: ReactElement) => ReactNode
}

export type AppPropsWithLayout = AppProps & {
  Component: NextPageWithLayout
  emotionCache?: EmotionCache
}

export type TPostStatus = "Private" | "Public" | "PublicOnDetail"
export type TPostType = "Post" | "Paper" | "Page"
export type PostSummarySource = "MANUAL" | "EXTRACTED" | "LEADING_BLOCK" | "NONE"

export type TPost = {
  id: string
  title: string
  slug: string
  createdAt?: string
  modifiedAt?: string
  published?: boolean
  listed?: boolean
  authorId?: number
  authorName?: string
  authorProfileImgUrl?: string
  thumbnail?: string
  summary?: string
  summarySource?: PostSummarySource
  tags?: string[]
  category?: string[]
  scheduledAt?: string | null
  publishedAt?: string | null
  seriesName?: string | null
  seriesOrder?: number | null
  wordCount?: number | null
  readingMinutes?: number | null
  canonicalUrl?: string | null

  date?: { start_date: string }
  type?: TPostType[]
  status?: TPostStatus[]
  author?: {
    id: string
    name: string
    profile_photo?: string
  }[]
  createdTime?: string
  modifiedTime?: string
  fullWidth?: boolean
}

export type TrustedContentHtml = {
  readonly kind: "trusted-content-html"
  readonly html: string
}

export type PostImageMetadata = {
  width: number
  height: number
  blurDataUrl?: string | null
}

export type PostRenderedImageMetadata = {
  width: number
  height: number
  blurDataUrl?: string
}

export type PostDetail = TPost & {
  content: string
  trustedContentHtml?: TrustedContentHtml
  hasExplicitThumbnail?: boolean
  tempDraft?: boolean
  imageMetadata?: Record<string, PostImageMetadata>
}

export type TPosts = TPost[]

export type TTags = {
  [tagName: string]: number
}
export type TCategories = {
  [category: string]: number
}

export type SchemeType = "light" | "dark"
export type BlogDesignType = "legacy"
export type LegacyBlogScheme = "light" | "dark"
export type { RsData, PostVisibility } from "./api"

