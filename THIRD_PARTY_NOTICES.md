# Third-Party Notices

This repository includes code and assets from the following open-source projects, used in compliance with their respective MIT, ISC, Apache-2.0, and SIL OFL 1.1 license terms.

---

## Pretendard Variable (Subset Web Font)

- Repository: https://github.com/orioncactus/pretendard (v1.3.9)
- Copyright: Copyright (c) 2021, Kil Hyung-jin, with Reserved Font Name `Pretendard`
- Usage: Modified Latin/punctuation/arrow variable subset (`public/fonts/AquilaSans-latin.woff2`, weights 400–700) loaded under the non-reserved font family name `AquilaSans` in `src/styles/ThemeProvider.tsx` and preloaded in `src/pages/_document.tsx` in compliance with OFL 1.1 Clause 3. Full license text is vendored at `public/fonts/Pretendard-OFL.txt`.
- License: SIL Open Font License, Version 1.1 (https://scripts.sil.org/OFL)

## Lucide Icons

- Repository: https://github.com/lucide-icons/lucide
- Reference paths: `icons/*.svg` (`24×24` monochrome SVG icon geometry used across public shell, feed, article detail, markdown renderer, lightbox, and showcase controls)
- Applied in: `src/components/icons/AppIcon.tsx`, `src/components/ProfileImage.tsx`, `src/components/branding/BrandMark.tsx`, `src/design-system/Toast.tsx`, `src/layouts/RootLayout/Header/NavBarSearchModel.tsx`, `src/components/quick-search/QuickSearchPalette.tsx`, `src/pages/about.tsx`, `src/routes/Feed/Footer.tsx`, `src/routes/Feed/FeedExplorer.tsx`, `src/routes/Feed/PostList/InitialLoadErrorState.tsx`, `src/routes/Detail/PostDetail/PostHeader.tsx`, `src/routes/Detail/PostDetail/PostDetailDesktopRails.tsx`, `src/routes/Detail/PostDetail/PostDetailMobileToc.tsx`, `src/routes/Detail/PostDetail/PostDetailNavigationChrome.tsx`, `src/routes/Detail/PostDetail/PostDetailRelatedSection.tsx`, `src/libs/markdown/staticMarkdownSegments.server.ts`, `src/libs/markdown/mermaidIcons.ts`, `src/libs/markdown/mermaidDiagramMeta.ts`, `src/libs/markdown/mermaidOverlayControls.ts`, `src/libs/markdown/codeBlockChromeHelpers.ts`, `src/libs/markdown/imageLightboxOverlay.ts`, `src/libs/markdown/mermaidPanZoom.ts`, `src/libs/markdown/mermaidRuntimeOverlay.ts`, `src/libs/markdown/mermaidInlinePanZoom.ts`, `src/routes/EasySubway/EasySubwayPageView.tsx`, `src/routes/EasySubway/EasySubwayRouteSpecTable.tsx`, `src/routes/EasySubway/EasySubwayTechSpecGrid.tsx`, `src/routes/Company/CompanyIcons.tsx`, `src/routes/Company/CompanyDeviceFrames.tsx`
- License: ISC License (Copyright (c) 2013-2022 Cole Bemis as part of Feather (MIT); Copyright (c) 2022 Lucide Contributors)

## Shiki, remark-rehype & rehype-stringify

- Repositories: https://github.com/shikijs/shiki, https://github.com/remarkjs/remark-rehype, https://github.com/rehypejs/rehype
- Usage: Build-time code syntax highlighting (`shiki`) and build-time Markdown-to-HTML pipeline (`remark-rehype`, `rehype-stringify`)
- Applied in: `src/libs/markdown/staticMarkdownShiki.server.ts`, `src/libs/markdown/staticMarkdownRenderer.server.ts`
- Licenses: MIT License

## Build & Runtime Integrations (`sharp`, `giscus`)

- Repositories:
  - https://github.com/lovell/sharp (Apache-2.0 — EXIF stripping, WebP optimization, 16×12 WebP LQIP generation, static 1200x630 OG PNG rendering)
  - https://github.com/giscus/giscus (MIT — GitHub Discussions serverless comments widget)
- Applied in: `scripts/notion/sync-posts.mjs`, `scripts/notion/image-lqip.mjs`, `scripts/notion/generate-og-images.mjs`, `src/routes/Detail/PostDetail/PostDetailCommentsSection.tsx`
- Licenses: MIT License, Apache License 2.0

---

## Standard MIT License Text

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
