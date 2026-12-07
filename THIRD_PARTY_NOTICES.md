# Third-Party Notices

This repository includes patterns and algorithms adapted from or inspired by the following open-source projects, used in compliance with their respective MIT, ISC, and CC0 1.0 terms.

---

## shadcn/ui

- Repository: https://github.com/shadcn-ui/ui
- Reference path: `apps/v4/registry/new-york-v4/ui/` (`card.tsx`, `table.tsx`, `command.tsx`, `sheet.tsx`, `dropdown-menu.tsx`, `avatar.tsx`, `empty.tsx`)
- Applied in: `src/components/ProfileImage.tsx`, `src/components/quick-search/QuickSearchPalette.tsx`, `src/components/quick-search/QuickSearchPalette.styles.ts`, `src/layouts/RootLayout/Header/NavBarMobileMenu.styles.ts`, `src/design-system/Toast.tsx`, `src/design-system/StatePresenters.tsx`, `src/routes/Error/index.tsx`, `src/routes/Feed/FeedExplorer.tsx`, `src/routes/Feed/FeedExplorer.styles.ts`, `src/routes/Feed/PostList/index.tsx`, `src/routes/Feed/PostList/InitialLoadErrorState.tsx`, `src/routes/About/AboutPageView.tsx`, `src/routes/About/AboutPage.styles.ts`, `src/routes/Company/CompanyPageView.tsx`, `src/routes/Company/CompanyDownloadPageView.tsx`, `src/routes/Company/CompanyDownload.styles.ts`, `src/routes/Company/CompanyBentoVisuals.tsx`, `src/routes/Company/CompanyFeatureCarousel.tsx`, `src/routes/Company/CompanyNews.styles.ts`, `src/routes/EasySubway/EasySubwayPageView.tsx`, `src/routes/EasySubway/EasySubwayPage.styles.ts`, `src/routes/EasySubway/EasySubwayFeatures.styles.ts`, `src/routes/EasySubway/EasySubwayScope.styles.ts`, `src/routes/EasySubway/EasySubwayRouteSpecTable.tsx`, `src/routes/EasySubway/EasySubwayTechSpecGrid.tsx`
- License: MIT License (Copyright (c) 2023 shadcn)

## Quartz v4

- Repository: https://github.com/jackyzha0/quartz
- Reference paths: `quartz/plugins/transformers/ofm.ts` (`.expand-button`), `quartz/components/scripts/mermaid.inline.ts` (`DiagramPanZoom`), `quartz/components/scripts/search.inline.ts`
- Applied in: `src/libs/markdown/MarkdownRendererInline.tsx`, `src/libs/markdown/inlineTokenScanners.ts`, `src/libs/markdown/mermaidPanZoom.ts`, `src/libs/markdown/mermaidRuntimeGeometry.ts`, `src/libs/markdown/mermaidRuntimeOverlay.ts`, `src/components/quick-search/QuickSearchPalette.tsx`, `src/components/quick-search/quickSearchHighlight.ts`, `src/routes/Detail/PostDetail/index.tsx`, `src/routes/Detail/PostDetail/PostHeader.tsx`, `src/routes/Detail/PostDetail/PostDetailTocModel.ts`, `src/routes/Detail/PostDetail/PostDetailRailModel.ts`, `src/routes/Detail/PostDetail/PostDetailNavigationModel.ts`, `src/routes/Detail/PostDetail/PostDetailNavigationChrome.tsx`
- License: MIT License (Copyright (c) 2021 Jacky Zhao)

## Mermaid Live Editor

- Repository: https://github.com/mermaid-js/mermaid-live-editor
- Reference paths: `src/lib/components/PanZoomToolbar.svelte`, `src/lib/components/FloatingToolbar.svelte`
- Applied in: `src/libs/markdown/mermaidPanZoom.ts`, `src/libs/markdown/mermaidRuntimeGeometry.ts`, `src/libs/markdown/mermaidRuntimeOverlay.ts`, `src/libs/markdown/components/MarkdownRendererRootMermaidStyles.ts`
- License: MIT License (Copyright (c) 2021 Knut Sveidqvist)

## uFuzzy

- Repository: https://github.com/leeoniya/uFuzzy
- Reference pattern: Split-token normalization and single-pass multi-token highlighting
- Applied in: `src/components/quick-search/quickSearchHighlight.ts`
- License: MIT License (Copyright (c) 2022 Leon Sorokin)

## Fumadocs

- Repository: https://github.com/fuma-nama/fumadocs
- Reference path: `packages/core/src/toc.tsx`, `packages/ui/src/components/layout/toc.tsx`, `packages/ui/src/components/callout.tsx`, `packages/ui/src/components/accordion.tsx`, `packages/ui/src/components/card.tsx`, `packages/base-ui/src/components/heading.tsx`, `packages/base-ui/src/components/codeblock.tsx`, search dialog combobox ARIA semantics, semantic admonition cards with vertical accent rail, rotating chevron accordions, structured link/attachment cards, TOC vertical guide rail with active thumb indicator, & reader navigation patterns
- Applied in: `src/libs/markdown/MarkdownRendererSegments.tsx`, `src/libs/markdown/components/HeadingAnchorButton.tsx`, `src/libs/markdown/components/MarkdownRendererRootBaseStyles.ts`, `src/libs/markdown/components/MarkdownRendererRootCalloutStyles.ts`, `src/libs/markdown/components/MarkdownRendererRootCardStyles.ts`, `src/libs/markdown/components/MarkdownRendererRootTableToggleStyles.ts`, `src/libs/markdown/components/MarkdownRendererRootMermaidStyles.ts`, `src/libs/markdown/components/PrettyCodeBlock.tsx`, `src/routes/Detail/PostDetail/index.tsx`, `src/routes/Detail/PostDetail/PostDetail.styles.ts`, `src/routes/Detail/PostDetail/PostDetailDesktopRails.tsx`, `src/routes/Detail/PostDetail/PostDetailTocModel.ts`, `src/routes/Detail/PostDetail/PostDetailRailModel.ts`, `src/routes/Detail/PostDetail/PostDetailRelatedSection.tsx`, `src/routes/Detail/PostDetail/usePostDetailRelatedPosts.ts`, `src/routes/Detail/PostDetail/PostDetailNavigationModel.ts`, `src/routes/Detail/PostDetail/PostDetailNavigationChrome.tsx`, `src/components/quick-search/QuickSearchPalette.tsx`
- License: MIT License (Copyright (c) 2024 Fuma Nama)

## SilverBullet

- Repository: https://github.com/silverbulletmd/silverbullet
- Reference path: Directive card metadata parsing patterns
- Applied in: `src/libs/markdown/renderingCardMetadataModel.ts`
- License: MIT License (Copyright (c) 2022 Zef Hemel / SilverBullet contributors)

## PrismJS

- Repository: https://github.com/PrismJS/prism
- Reference pattern: Lazy Prism language grammar loading and fenced code block syntax highlighting
- Applied in: `src/libs/markdown/prismRuntime.ts`, `src/libs/markdown/prismEffectRuntime.ts`
- License: MIT License (Copyright (c) 2012-2024 Lea Verou & PrismJS contributors)

## Starlight

- Repository: https://github.com/withastro/starlight
- Reference pattern: `packages/starlight/components/SkipLink.astro` keyboard skip navigation, code frame / Expressive Code progressive enhancement, `MobileTableOfContents` sticky section bar
- Applied in: `src/layouts/RootLayout/index.tsx`, `src/libs/markdown/useTrustedHtmlCodeBlocksEffect.ts`, `src/routes/Detail/PostDetail/PostDetailMobileToc.tsx`
- License: MIT License (Copyright (c) 2023 Astro Contributors)

## Shiki (`@shikijs/transformers`)

- Repository: https://github.com/shikijs/shiki
- Reference path: `packages/transformers/src/transformers/notation-diff.ts`, `meta-highlight.ts`, `meta-highlight-word.ts`
- Applied in: `src/libs/markdown/codeBlockMetaScanner.ts`, `src/libs/markdown/prismRuntime.ts`, `src/libs/markdown/components/MarkdownRendererRootCodeStyles.ts`
- License: MIT License (Copyright (c) 2021 Pine Wu, Anthony Fu)

## VitePress

- Repository: https://github.com/vuejs/vitepress
- Reference path: `src/node/markdown/plugins/preWrapper.ts`
- Applied in: `src/libs/markdown/codeBlockMetaScanner.ts`, `src/libs/markdown/renderingCodeModel.ts`
- License: MIT License (Copyright (c) 2019-present Evan You & VitePress Contributors)

## medium-zoom & PhotoSwipe

- Repositories: https://github.com/francoischalifour/medium-zoom, https://github.com/dimsemenov/PhotoSwipe
- Reference path: `medium-zoom` overlay stage and `PhotoSwipe` 2-pointer pinch-to-zoom distance tracking & double-tap zoom toggle
- Applied in: `src/libs/markdown/imageLightboxOverlay.ts`, `src/libs/markdown/mermaidPanZoom.ts`
- License: MIT License (Copyright (c) 2017 François Chalifour, Copyright (c) 2014-2024 Dmitry Semenov)

## Docusaurus

- Repository: https://github.com/facebook/docusaurus
- Reference path: `packages/docusaurus-theme-classic/src/theme/BackToTopButton/index.tsx`, `packages/docusaurus-theme-common/src/hooks/useCodeWordWrap.ts`, `packages/docusaurus-theme-classic/src/theme/CodeBlock/Buttons/WordWrapButton/index.tsx`, `packages/docusaurus-theme-classic/src/theme/CodeBlock/Buttons/CopyButton/index.tsx`, `packages/docusaurus-theme-classic/src/theme/Heading/index.tsx`
- Applied in: `src/libs/markdown/components/PrettyCodeBlock.tsx`, `src/libs/markdown/useTrustedHtmlCodeBlocksEffect.ts`, `src/libs/markdown/components/MarkdownRendererRootCodeStyles.ts`, `src/libs/markdown/MarkdownRendererComponents.tsx`, `src/routes/Detail/PostDetail/index.tsx`, `src/routes/Detail/PostDetail/PostDetailNavigationChrome.tsx`
- License: MIT License (Copyright (c) Meta Platforms, Inc. and affiliates.)

## Yet Another React Lightbox

- Repository: https://github.com/igordanchenko/yet-another-react-lightbox
- Reference paths: `src/styles.scss`, `src/_common.scss`, `src/modules/Toolbar.tsx`, `src/modules/Navigation/Navigation.tsx`, `src/plugins/zoom/ZoomButton.tsx`
- Applied in: `src/libs/markdown/imageLightboxOverlay.ts`
- License: MIT License (Copyright (c) 2022 Igor Danchenko)

## cmdk & github/hotkey

- Repositories: https://github.com/pacocoursey/cmdk, https://github.com/github/hotkey
- Reference pattern: Single-pass ASCII token matching, grouped icon command list with active-item `scrollIntoView`, and capture-phase focus trap
- Applied in: `src/components/quick-search/QuickSearchPalette.tsx`, `src/components/quick-search/QuickSearchPalette.styles.ts`
- License: MIT License (Copyright (c) 2022 Paco Coursey, Copyright (c) 2018 GitHub, Inc.)

## tailwind-nextjs-starter-blog & hugo-PaperMod

- Repositories: https://github.com/timlrx/tailwind-nextjs-starter-blog, https://github.com/adityatelange/hugo-PaperMod
- Reference patterns: Single canonical public reader layout and typography (`SectionContainer.tsx`, `Header.tsx`, `MobileNav.tsx`, `SearchButton.tsx`, `ListLayoutWithTags.tsx`, `ListLayout.tsx`, `Tag.tsx`, `Footer.tsx`, `PostLayout.tsx`, `PageTitle.tsx`, `ScrollTopAndComment.tsx`, `AuthorLayout.tsx`, `app/Main.tsx`, `app/not-found.tsx`), and typography-first single post header without duplicate hero banners (`hugo-PaperMod` `cover.hiddenInSingle`)
- Applied in: `src/components/error/ErrorFallbackView.tsx`, `src/layouts/RootLayout/index.tsx`, `src/layouts/RootLayout/Header/index.tsx`, `src/layouts/RootLayout/Header/Logo.tsx`, `src/layouts/RootLayout/Header/NavBar.tsx`, `src/layouts/RootLayout/Header/NavBarMobileMenu.styles.ts`, `src/layouts/RootLayout/Header/NavBarSearchModel.tsx`, `src/pages/about.tsx`, `src/pages/series.tsx`, `src/routes/Feed/index.tsx`, `src/routes/Feed/TagList.tsx`, `src/routes/Feed/FeedExplorer.tsx`, `src/routes/Feed/FeedExplorer.styles.ts`, `src/routes/Feed/SearchInput.tsx`, `src/routes/Feed/PostList/index.tsx`, `src/routes/Feed/PostList/PostCard.tsx`, `src/routes/Feed/PostList/PinnedPosts.tsx`, `src/routes/Feed/Footer.tsx`, `src/routes/Series/SeriesArchiveModel.ts`, `src/routes/Series/SeriesArchivePageView.tsx`, `src/routes/Series/SeriesArchive.styles.ts`, `src/routes/About/AboutPageView.tsx`, `src/routes/About/AboutPage.styles.ts`, `src/routes/Error/index.tsx`, `src/libs/og/ogUrl.ts`, `src/routes/Detail/PostDetail/index.tsx`, `src/routes/Detail/PostDetail/PostDetail.styles.ts`, `src/routes/Detail/PostDetail/PostHeader.tsx`, `src/routes/Detail/PostDetail/PostHeader.styles.ts`, `src/routes/Detail/PostDetail/PostDetailSeriesCard.tsx`, `src/routes/Detail/PostDetail/PostDetailSection.styles.ts`, `src/routes/Detail/PostDetail/PostDetailActionSections.tsx`, `src/routes/Detail/PostDetail/postDetailMetadataModel.ts`
- Licenses: MIT License (Copyright (c) 2021 Timothy Lin, Copyright (c) 2020 adityatelange)

## next-saas-stripe-starter, Magic UI, Launch UI & shadcn/taxonomy

- Repositories: https://github.com/mickasmt/next-saas-stripe-starter, https://github.com/magicuidesign/magicui, https://github.com/launch-ui/launch-ui, https://github.com/shadcn-ui/taxonomy
- Reference paths: `next-saas-stripe-starter` `components/layout/site-header.tsx`, `components/sections/` (`grid-section.tsx`, `hero-starter.tsx`, `modules-showcase.tsx`, `why-modular.tsx`, `pricing-comparison.tsx`, `closing-cta.tsx`, `site-footer.tsx` — `1080px` vertical architectural border rails, pill announcement hero, modular showcase cards, feature matrix comparison table, closing banner, and multi-column footer); `magicui` `registry/magicui/` (`bento-grid.tsx`, `android.tsx`, `particles.tsx` — `22rem` 3-column BentoGrid cards with hover slide-up CTA reveal, `380×830` `<clipPath>` SVG Android hardware frame, and spatial canvas particle field); `launch-ui` `components/sections/stats/default.tsx` (`tabular-nums` stat strip); `taxonomy` `app/(marketing)/page.tsx` (editorial SaaS marketing cadence and clean white surface tokens)
- Applied in: `src/components/branding/MagicAndroidChrome.tsx`, `src/routes/Company/CompanyPageView.tsx`, `src/routes/Company/CompanyPageModel.ts`, `src/routes/Company/CompanyDownloadPageView.tsx`, `src/routes/Company/CompanyDownloadModel.ts`, `src/routes/Company/CompanyBentoVisuals.tsx`, `src/routes/Company/CompanyCapabilityVisuals.tsx`, `src/routes/Company/CompanyDeviceFrames.tsx`, `src/routes/Company/CompanyFeatureCarousel.tsx`, `src/routes/Company/CompanyHeroParticles.tsx`, `src/routes/Company/CompanyPage.styles.ts`, `src/routes/Company/CompanySection.styles.ts`, `src/routes/Company/CompanyShowcase.styles.ts`, `src/routes/Company/CompanyDownload.styles.ts`, `src/routes/Company/CompanyNews.styles.ts`, `src/routes/Company/useCompanySurfaceMotion.ts`, `src/routes/EasySubway/EasySubwayPageView.tsx`, `src/routes/EasySubway/EasySubwayPage.styles.ts`, `src/routes/EasySubway/EasySubwayFeatures.styles.ts`, `src/routes/EasySubway/EasySubwayScope.styles.ts`, `src/routes/EasySubway/EasySubwayRouteSpecTable.tsx`, `src/routes/EasySubway/EasySubwayTechSpecGrid.tsx`
- Licenses: MIT License (Copyright (c) 2023 Mickasmt, Copyright (c) 2023-present Dillion Verma, Copyright (c) Mikolaj Dobrucki, Copyright (c) 2023 shadcn)

## Sonner & Upptime

- Repositories: https://github.com/emilkowalski/sonner, https://github.com/upptime/upptime
- Reference patterns: Sonner elevated toast notification anatomy (`sonner.tsx` tone icon + clean title/description card) and Upptime 16-slot status bar telemetry visualization
- Applied in: `src/design-system/Toast.tsx`, `src/routes/Company/CompanyBentoVisuals.tsx`
- Licenses: MIT License (Copyright (c) 2023 Emil Kowalski, Copyright (c) 2020 Anand Chowdhary)

## Koenig Editor

- Repository: https://github.com/TryGhost/Koenig
- Reference paths: `packages/koenig-lexical/` (`BookmarkCard`, `ToggleCard`, `FileCard` — structured bookmark/toggle/file cards)
- Applied in: `src/libs/markdown/MarkdownRendererSegments.tsx`, `src/libs/markdown/components/MarkdownRendererRootCardStyles.ts`, `src/libs/markdown/components/MarkdownRendererRootTableToggleStyles.ts`
- License: MIT License (Copyright (c) Ghost Foundation)

## Lucide Icons

- Repository: https://github.com/lucide-icons/lucide
- Reference paths: `icons/*.svg` (`24×24` monochrome SVG icon geometry used across public shell, feed, article detail, markdown renderer, lightbox, and showcase controls)
- Applied in: `src/components/icons/AppIcon.tsx`, `src/components/ProfileImage.tsx`, `src/components/branding/BrandMark.tsx`, `src/design-system/Toast.tsx`, `src/layouts/RootLayout/Header/NavBarSearchModel.tsx`, `src/components/quick-search/QuickSearchPalette.tsx`, `src/pages/about.tsx`, `src/routes/Feed/Footer.tsx`, `src/routes/Feed/FeedExplorer.tsx`, `src/routes/Feed/PostList/PostCard.tsx`, `src/routes/Feed/PostList/InitialLoadErrorState.tsx`, `src/routes/Detail/PostDetail/PostHeader.tsx`, `src/routes/Detail/PostDetail/PostDetailMobileToc.tsx`, `src/routes/Detail/PostDetail/PostDetailNavigationChrome.tsx`, `src/routes/Detail/PostDetail/PostDetailRelatedSection.tsx`, `src/libs/markdown/MarkdownRendererSegments.tsx`, `src/libs/markdown/MarkdownRendererFootnotes.tsx`, `src/libs/markdown/components/HeadingAnchorButton.tsx`, `src/libs/markdown/components/PrettyCodeBlock.tsx`, `src/libs/markdown/imageLightboxOverlay.ts`, `src/libs/markdown/mermaidPanZoom.ts`, `src/libs/markdown/mermaidRuntimeOverlay.ts`, `src/routes/EasySubway/EasySubwayPageView.tsx`, `src/routes/EasySubway/EasySubwayTechSpecGrid.tsx`, `src/routes/Company/CompanyIcons.tsx`, `src/routes/Company/CompanyDeviceFrames.tsx`, `public/images/default-profile.svg`
- License: ISC License (Copyright (c) 2013-2022 Cole Bemis as part of Feather (MIT); Copyright (c) 2022 Lucide Contributors)

## Simple Icons

- Repository: https://github.com/simple-icons/simple-icons
- Reference paths: `icons/apple.svg`, `icons/windows.svg`, `icons/linux.svg`, `icons/github.svg`, `icons/kakaotalk.svg` (`24×24` monochrome brand silhouettes)
- Applied in: `src/routes/Company/CompanyIcons.tsx`, `src/pages/about.tsx`, `src/routes/Feed/Footer.tsx`
- License: CC0 1.0 Universal (Public Domain Dedication)

## Notion SDK for JavaScript (`@notionhq/client`)

- Repository: https://github.com/makenotion/notion-sdk-js
- Usage: Official Notion API client (`Client`, `extractNotionId`, `dataSources.query`, `dataSources.retrieve`, `databases.retrieve`, `pages.retrieve`, `blocks.children.list`, `blocks.children.append`, `pages.create`, `fileUploads`, `iteratePaginatedAPI`) for syncing published blog posts, syncing the dedicated profile page, and seeding snapshot content
- Applied in: `scripts/notion/sync-posts.mjs`, `scripts/notion/sync-profile.mjs`, `scripts/notion/seed-from-snapshot.mjs`
- License: MIT License (Copyright (c) 2021 Notion Labs, Inc.)

## ThumbHash

- Repository: https://github.com/evanw/thumbhash
- Reference patterns: Compact binary LQIP encoder (`rgbaToThumbHash`) and server-side decoder (`thumbHashToRGBA`, `rgbaToDataURL`) used at build time to render blur image placeholders without client decoder JS
- Applied in: `scripts/notion/thumbhash-encode.mjs`, `src/libs/server/thumbHash.ts`
- License: MIT License (Copyright (c) 2023 Evan Wallace)

## Shiki, MiniSearch, remark-rehype & rehype-stringify

- Repositories: https://github.com/shikijs/shiki, https://github.com/lucaong/minisearch, https://github.com/remarkjs/remark-rehype, https://github.com/rehypejs/rehype
- Usage: Build-time code syntax highlighting (`shiki`), build-time Markdown-to-HTML pipeline (`remark-rehype`, `rehype-stringify`), and static chunked inverted search index (`minisearch`)
- Applied in: `src/libs/markdown/staticMarkdownShiki.server.ts`, `src/libs/markdown/staticMarkdownRenderer.server.ts`, `scripts/notion/build-static-artifacts.mjs`, `src/libs/staticContent/staticSearchEngine.ts`, `src/libs/staticContent/staticSearchClient.ts`
- Licenses: MIT License

## Cleanroom Reference Patterns (Notion Sync, Hangul Search, Reading Time, Prerendered Mermaid, OG Cards, Comments)

- Repositories:
  - https://github.com/souvikinator/notion-to-md (MIT — `synced_block` lookup, block conversion)
  - https://github.com/otoyo/astro-notion-blog (MIT — Notion media mirroring, image optimization, bookmark OG unfurling)
  - https://github.com/NotionX/react-notion-x (MIT — retry/backoff, mixed CJK/Latin reading time estimation)
  - https://github.com/sindresorhus/p-limit (MIT — bounded concurrency limiter)
  - https://github.com/ngryman/reading-time (MIT — reading time estimation formula)
  - https://github.com/microlinkhq/metascraper (MIT — HTML meta tag extraction priorities)
  - https://github.com/toss/es-hangul (MIT — Korean Hangul choseong/jamo decomposition)
  - https://github.com/remcohaszing/rehype-mermaid (MIT — build-time Mermaid SVG prerendering pattern)
  - https://github.com/lovell/sharp (Apache-2.0 — EXIF stripping, WebP optimization, static 1200x630 OG PNG rendering)
  - https://github.com/giscus/giscus (MIT — GitHub Discussions serverless comments widget)
- Applied in: `scripts/notion/sync-posts.mjs`, `scripts/notion/notion-blocks-to-markdown.mjs`, `scripts/notion/network-safety.mjs`, `scripts/notion/bookmark-unfurl.mjs`, `scripts/notion/reading-stats.mjs`, `scripts/notion/prerender-mermaid.mjs`, `scripts/notion/generate-og-images.mjs`, `scripts/notion/build-static-artifacts.mjs`, `src/libs/markdown/readingTimeModel.ts`, `src/libs/staticContent/hangulSearch.ts`, `src/libs/markdown/internalWikilinkResolver.ts`, `src/routes/Detail/PostDetail/PostDetailBacklinksSection.tsx`, `src/routes/Detail/PostDetail/PostDetailCommentsSection.tsx`, `src/routes/Tags/TagsArchivePageView.tsx`
- Licenses: MIT License, Apache License 2.0

---

## Standard MIT License Text

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
