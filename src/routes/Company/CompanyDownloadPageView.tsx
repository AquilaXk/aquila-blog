import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { CONFIG } from "site.config"
import BrandMark, { ArrowRightGlyph } from "src/components/branding/BrandMark"
import {
  CONSORS_OFFICE_LATEST_RELEASE_URL,
  CONSORS_OFFICE_OS_MAP,
  CONSORS_OFFICE_OS_PLATFORMS,
  CONSORS_OFFICE_RELEASES_URL,
  CONSORS_OFFICE_REPO_URL,
  CONSORS_OFFICE_SITE_URL,
  CONSORS_OFFICE_STUDIO_MODULES,
  detectClientDownloadOs,
  resolveConsorsOfficeAssetUrl,
  resolvePlatformChecksums,
  type ConsorsOfficeReleaseInfo,
  type DownloadOsKey,
} from "src/routes/Company/CompanyDownloadModel"
import {
  AppleOsGlyph,
  CheckGlyph,
  CompanyVectorIcon,
  CopyGlyph,
  DownloadGlyph,
  LinuxOsGlyph,
  SparklesGlyph,
  WindowsOsGlyph,
} from "src/routes/Company/CompanyIcons"
import {
  BLOG_HOME_URL,
  COMPANY_FOOTER_LINK_GROUPS,
  COMPANY_SURFACE,
  CONSORS_OFFICE_DOCUMENT_ENGINES,
  CONTACT_MAILTO,
  FILEFAIRY_SITE_URL,
  FILEFAIRY_URL,
  resolveCompanySubpageFooterHref,
} from "src/routes/Company/CompanyPageModel"
import * as S from "src/routes/Company/CompanyPage.styles"
import * as Sec from "src/routes/Company/CompanySection.styles"
import * as D from "src/routes/Company/CompanyDownload.styles"
import { useCompanySurfaceMotion } from "src/routes/Company/useCompanySurfaceMotion"

type Props = {
  initialOs: DownloadOsKey
  hasExplicitOsQuery: boolean
  surfaceUrl: string
  companyUrl: string
  release?: ConsorsOfficeReleaseInfo | null
  language?: "ko" | "en"
}

const renderOsGlyph = (os: DownloadOsKey, size = 17) => {
  switch (os) {
    case "windows":
      return <WindowsOsGlyph size={size} />
    case "linux":
      return <LinuxOsGlyph size={size} />
    case "macos":
      return <AppleOsGlyph size={size} />
    default: {
      const _exhaustive: never = os
      return _exhaustive
    }
  }
}

const CompanyDownloadPageView: React.FC<Props> = ({
  initialOs,
  hasExplicitOsQuery,
  surfaceUrl,
  companyUrl,
  release = null,
  language = "ko",
}) => {
  const isEn = language === "en"
  const surfaceRef = useCompanySurfaceMotion<HTMLDivElement>()
  const [activeOs, setActiveOs] = useState<DownloadOsKey>(initialOs)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyResetTimerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current)
        copyResetTimerRef.current = null
      }
    },
    []
  )

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const queryOs = new URLSearchParams(window.location.search).get("os")?.trim().toLowerCase()
        if (queryOs === "macos" || queryOs === "windows" || queryOs === "linux") {
          setActiveOs((current) => (current === queryOs ? current : queryOs))
          return
        }
      } catch {
        // ignore malformed query string
      }
    }
    if (hasExplicitOsQuery || typeof navigator === "undefined") return
    const detected = detectClientDownloadOs(navigator.userAgent, navigator.platform || "")
    setActiveOs((current) => (current === detected ? current : detected))
  }, [hasExplicitOsQuery])

  const handleSelectOs = (nextOs: DownloadOsKey) => {
    setActiveOs(nextOs)
    if (typeof window === "undefined") return
    try {
      const nextUrl = new URL(window.location.href)
      nextUrl.searchParams.set("os", nextOs)
      window.history.replaceState(null, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`)
    } catch {
      // ignore malformed URL state
    }
  }

  const handleOsTabListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const count = CONSORS_OFFICE_OS_PLATFORMS.length
    if (count === 0) return

    const currentIndex = CONSORS_OFFICE_OS_PLATFORMS.findIndex((platform) => platform.os === activeOs)
    const safeIndex = currentIndex >= 0 ? currentIndex : 0
    let nextIndex: number | null = null

    if (event.key === "ArrowRight") {
      nextIndex = (safeIndex + 1) % count
    } else if (event.key === "ArrowLeft") {
      nextIndex = (safeIndex - 1 + count) % count
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = count - 1
    }

    if (nextIndex === null) return
    event.preventDefault()
    const nextPlatform = CONSORS_OFFICE_OS_PLATFORMS[nextIndex]
    if (!nextPlatform) return
    handleSelectOs(nextPlatform.os)
    const tabs = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    tabs[nextIndex]?.focus()
  }

  const handleCopySnippet = async (id: string, command: string) => {
    let copied = false
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(command)
        copied = true
      } else if (typeof document !== "undefined" && typeof document.execCommand === "function") {
        const textarea = document.createElement("textarea")
        textarea.value = command
        textarea.style.position = "fixed"
        textarea.style.opacity = "0"
        textarea.style.pointerEvents = "none"
        document.body.appendChild(textarea)
        textarea.select()
        copied = document.execCommand("copy")
        document.body.removeChild(textarea)
      }
    } catch {
      copied = false
    }
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current)
      copyResetTimerRef.current = null
    }
    if (copied) {
      setCopiedId(id)
      copyResetTimerRef.current = window.setTimeout(() => {
        copyResetTimerRef.current = null
        setCopiedId((current) => (current === id ? null : current))
      }, 2000)
    } else {
      setCopiedId(null)
    }
  }

  const currentPlatform = CONSORS_OFFICE_OS_MAP[activeOs]
  const platformChecksums = resolvePlatformChecksums(activeOs, release)
  const releaseSummaryHref =
    release && release.releaseUrl.startsWith(`${CONSORS_OFFICE_RELEASES_URL}/tag/`)
      ? release.releaseUrl
      : CONSORS_OFFICE_LATEST_RELEASE_URL
  const versionChipLabel = release ? `${release.tag} · ${release.publishedDate}` : "최신 정식 릴리스"

  return (
    <S.CompanySurface ref={surfaceRef} data-download-page data-active-os={activeOs}>
      <S.SurfaceHeader data-header data-scroll-reactive="true">
        <S.HeaderInner>
          <S.BrandLink href={companyUrl} style={{ minHeight: 44 }}>
            <BrandMark priority />
            <span>{COMPANY_SURFACE.name}</span>
          </S.BrandLink>
          <S.SurfaceNav aria-label="다운로드 둘러보기">
            <S.NavLink href={companyUrl}>프로젝트들</S.NavLink>
            <S.NavLink href={`${companyUrl}#work`}>제품</S.NavLink>
            <S.NavLink href={surfaceUrl} aria-current="page">
              다운로드
            </S.NavLink>
            <S.NavLink href={BLOG_HOME_URL}>기술 블로그</S.NavLink>
          </S.SurfaceNav>
          <S.HeaderAction href={CONTACT_MAILTO}>
            <span>문의하기</span>
            <ArrowRightGlyph size={14} />
          </S.HeaderAction>
        </S.HeaderInner>
      </S.SurfaceHeader>

      <D.DownloadAnnouncementBar>
        <D.DownloadAnnouncementInner>
          <span className="annBadge">
            <SparklesGlyph size={11} />
            <span>{release ? "최신 릴리스" : "정식 배포"}</span>
          </span>
          <span>
            {release
              ? `ConsorsOffice ${release.tag} 정식 배포 (${release.publishedDate}) — macOS · Windows · Linux 설치 파일 및 서명 체크섬`
              : "ConsorsOffice 데스크탑 정식 릴리스 — macOS · Windows · Linux 설치 파일 및 서명 체크섬"}
          </span>
          <a href={releaseSummaryHref} target="_blank" rel="noopener noreferrer">
            <span>{release ? "릴리스 노트 보기" : "최신 릴리스 보기"}</span>
            <ArrowRightGlyph size={13} />
          </a>
        </D.DownloadAnnouncementInner>
      </D.DownloadAnnouncementBar>

      <main id="main-content" tabIndex={-1}>
        <nav
          aria-label={isEn ? "Breadcrumb" : "현재 위치"}
          data-ui="surface-breadcrumb"
          style={{
            maxWidth: "74rem",
            margin: "0 auto",
            padding: "0.75rem 1.5rem 0",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "0.4rem",
            fontSize: "0.875rem",
            color: "var(--aq-muted)",
          }}
        >
          <a href={BLOG_HOME_URL} style={{ color: "var(--aq-accent-link, var(--aq-accent))", fontWeight: 600 }}>
            ← AquilaLog
          </a>
          <span aria-hidden="true">/</span>
          <a href={companyUrl} style={{ color: "var(--aq-text-secondary)", fontWeight: 500 }}>
            {isEn ? "Projects" : "프로젝트들"}
          </a>
          <span aria-hidden="true">/</span>
          <span aria-current="page" style={{ color: "var(--aq-text)", fontWeight: 600 }}>
            {isEn ? "Download" : "다운로드"}
          </span>
        </nav>
        {isEn ? (
          <div
            role="note"
            data-ui="surface-language-notice"
            style={{
              maxWidth: "74rem",
              margin: "0.625rem auto 0",
              padding: "0.625rem 1.25rem",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.5rem 1rem",
              borderRadius: "var(--aq-radius-xs)",
              border: "1px solid var(--aq-border)",
              background: "var(--aq-surface-subtle)",
              color: "var(--aq-text-secondary)",
              fontSize: "0.875rem",
            }}
          >
            <span>
              <strong style={{ marginRight: "0.5rem", color: "var(--aq-text)" }}>KR</strong>
              This showcase page is currently provided in Korean.
            </span>
            <a href={BLOG_HOME_URL} style={{ color: "var(--aq-accent-link, var(--aq-accent))", fontWeight: 600 }}>
              Back to AquilaLog →
            </a>
          </div>
        ) : null}
        <D.DownloadHeaderBand>
          <D.DownloadHeaderRow>
            <h1>
              ConsorsOffice
              <span>다운로드</span>
            </h1>
            <D.CtaRow style={{ marginTop: 0 }}>
              <D.SecondaryActionPill
                href={CONSORS_OFFICE_SITE_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                ConsorsOffice 프로젝트 사이트
              </D.SecondaryActionPill>
              <D.SecondaryActionPill
                href={CONSORS_OFFICE_RELEASES_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                이전 릴리스 보기
              </D.SecondaryActionPill>
            </D.CtaRow>
          </D.DownloadHeaderRow>
        </D.DownloadHeaderBand>

        <D.StickyOsNav aria-label="운영체제 선택">
          <D.StickyOsNavInner
            role="tablist"
            aria-label="ConsorsOffice 지원 운영체제"
            onKeyDown={handleOsTabListKeyDown}
          >
            {CONSORS_OFFICE_OS_PLATFORMS.map((platform) => {
              const selected = platform.os === activeOs
              return (
                <D.OsTabButton
                  key={platform.os}
                  id={`os-tab-${platform.os}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="desktop-app"
                  tabIndex={selected ? 0 : -1}
                  data-os={platform.os}
                  $active={selected}
                  onClick={() => handleSelectOs(platform.os)}
                >
                  {renderOsGlyph(platform.os, 16)}
                  <span>{platform.label}</span>
                </D.OsTabButton>
              )
            })}
          </D.StickyOsNavInner>
        </D.StickyOsNav>

        <D.DownloadSectionBand id="desktop-app" role="tabpanel" aria-labelledby={`os-tab-${activeOs}`}>
          <D.DownloadSectionInner>
            <D.SectionHeaderRow>
              <h2 id="consorsoffice-desktop-heading">ConsorsOffice Desktop</h2>
              <D.VersionChip
                href={releaseSummaryHref}
                data-ui="consorsoffice-release-version"
                target="_blank"
                rel="noopener noreferrer"
              >
                {versionChipLabel}
              </D.VersionChip>
            </D.SectionHeaderRow>
            <D.SectionDescription>
              자체 Pure-Rust 문서 엔진 5종으로 문서·시트·슬라이드·PDF·한글(HWP/HWPX)·Pages 파일을 외부 서버
              전송 없이 기기 안에서 여는 오프라인 올인원 오피스입니다.
            </D.SectionDescription>
            <D.CtaRow>
              {currentPlatform.actions.map((action) => {
                const actionHref = resolveConsorsOfficeAssetUrl(action.assetName, release)
                return action.variant === "primary" ? (
                  <D.PrimaryActionPill key={action.label} href={actionHref}>
                    <DownloadGlyph size={16} />
                    <span>{action.label}</span>
                  </D.PrimaryActionPill>
                ) : (
                  <D.SecondaryActionPill key={action.label} href={actionHref}>
                    {action.label}
                  </D.SecondaryActionPill>
                )
              })}
            </D.CtaRow>
            <D.RequirementBlock>
              <p className="reqLabel">최소 요구사항</p>
              <p className="reqBody">{currentPlatform.requirements}</p>
              <p className="reqNote">{currentPlatform.installNote}</p>
            </D.RequirementBlock>
          </D.DownloadSectionInner>
        </D.DownloadSectionBand>

        <D.DownloadSectionBand id="verify-install" aria-labelledby="consorsoffice-verify-heading">
          <D.DownloadSectionInner>
            <D.SectionHeaderRow>
              <h2 id="consorsoffice-verify-heading">설치 및 체크섬 검증</h2>
              <D.VersionChip
                href={CONSORS_OFFICE_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                Rust · Tauri v2
              </D.VersionChip>
            </D.SectionHeaderRow>
            <D.SectionDescription>
              릴리스에 포함된 SHA-256 체크섬 파일과 대조하거나 터미널에서 패키지를 바로 설치할 수
              있습니다.
            </D.SectionDescription>
            <D.SnippetList>
              {currentPlatform.snippets.map((snippet) => {
                const isCopied = copiedId === snippet.id
                return (
                  <D.SnippetGroup key={snippet.id}>
                    <D.SnippetHeader>
                      {renderOsGlyph(snippet.os, 16)}
                      <span>{snippet.title}</span>
                    </D.SnippetHeader>
                    <D.SnippetBox>
                      <code>{snippet.command}</code>
                      <D.CopyButton
                        type="button"
                        aria-label={`${snippet.title} 명령어 복사`}
                        onClick={() => handleCopySnippet(snippet.id, snippet.command)}
                      >
                        {isCopied ? <CheckGlyph size={15} /> : <CopyGlyph size={15} />}
                        <span>{isCopied ? "복사됨" : "복사"}</span>
                      </D.CopyButton>
                    </D.SnippetBox>
                  </D.SnippetGroup>
                )
              })}
            </D.SnippetList>
            {release && platformChecksums.length > 0 && (
              <D.SnippetList data-ui="consorsoffice-release-checksums">
                {platformChecksums.map((entry) => {
                  const checksumId = `checksum-${entry.assetName}`
                  const isCopied = copiedId === checksumId
                  return (
                    <D.SnippetGroup key={checksumId}>
                      <D.SnippetHeader>
                        <CompanyVectorIcon name="file-check-2" size={16} strokeWidth={1.85} />
                        <span>{entry.assetName} SHA-256</span>
                      </D.SnippetHeader>
                      <D.SnippetBox>
                        <code>{entry.sha256}</code>
                        <D.CopyButton
                          type="button"
                          aria-label={`${entry.assetName} SHA-256 해시 복사`}
                          onClick={() => handleCopySnippet(checksumId, entry.sha256)}
                        >
                          {isCopied ? <CheckGlyph size={15} /> : <CopyGlyph size={15} />}
                          <span>{isCopied ? "복사됨" : "복사"}</span>
                        </D.CopyButton>
                      </D.SnippetBox>
                    </D.SnippetGroup>
                  )
                })}
              </D.SnippetList>
            )}
          </D.DownloadSectionInner>
        </D.DownloadSectionBand>

        <D.DownloadSectionBand id="studio-modules" aria-labelledby="consorsoffice-modules-heading">
          <D.DownloadSectionInner>
            <D.SectionHeaderRow>
              <h2 id="consorsoffice-modules-heading">내장 스튜디오 모듈</h2>
              <D.VersionChip
                href={`${CONSORS_OFFICE_REPO_URL}/blob/main/docs/product-spec.md`}
                target="_blank"
                rel="noopener noreferrer"
              >
                6개 통합 워크스페이스
              </D.VersionChip>
            </D.SectionHeaderRow>
            <D.SectionDescription>
              단일 앱 설치만으로 아래 모든 문서·데이터 편집기와 로컬 변환 도구를 바로 사용할 수 있습니다.
            </D.SectionDescription>
            <D.StudioModulesGrid>
              {CONSORS_OFFICE_STUDIO_MODULES.map((mod) => (
                <D.StudioModuleCardWrap key={mod.id} data-spotlight="true">
                  <div className="moduleHead">
                    <span className="moduleIcon">
                      <CompanyVectorIcon name={mod.icon} size={22} strokeWidth={1.85} />
                    </span>
                    <h3>{mod.title}</h3>
                    <D.FormatChip>{mod.badge}</D.FormatChip>
                  </div>
                  <p>{mod.description}</p>
                  <D.SecondaryActionPill
                    href={mod.actionHref}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {mod.actionLabel}
                  </D.SecondaryActionPill>
                </D.StudioModuleCardWrap>
              ))}
            </D.StudioModulesGrid>
          </D.DownloadSectionInner>
        </D.DownloadSectionBand>

        <D.DownloadSectionBand id="document-engines" aria-labelledby="consorsoffice-engines-heading">
          <D.DownloadSectionInner>
            <D.SectionHeaderRow>
              <h2 id="consorsoffice-engines-heading">내장 Pure-Rust 문서 엔진 5종</h2>
              <D.VersionChip
                href={CONSORS_OFFICE_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                Rust · WebAssembly
              </D.VersionChip>
            </D.SectionHeaderRow>
            <D.SectionDescription>
              ConsorsOffice의 포맷 파싱과 렌더링을 맡는 5개 오픈소스 엔진을 독립 크레이트와 CLI·WebAssembly
              SDK로도 공개합니다.
            </D.SectionDescription>
            <D.DocumentEngineGrid role="list" aria-label="ConsorsOffice 내장 문서 엔진 목록">
              {CONSORS_OFFICE_DOCUMENT_ENGINES.map((engine) => (
                <li key={engine.id}>
                  <D.DocumentEngineCard
                    href={engine.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${engine.name} (${engine.formats}) GitHub 저장소`}
                  >
                    <div className="engineTop">
                      <span className="engineTitle">{engine.name}</span>
                      <span className="engineFormats">{engine.formats}</span>
                    </div>
                    <p>{engine.summary}</p>
                  </D.DocumentEngineCard>
                </li>
              ))}
            </D.DocumentEngineGrid>
          </D.DownloadSectionInner>
        </D.DownloadSectionBand>

        <D.DownloadSectionBand id="web-convert-api" aria-labelledby="filefairy-link-heading">
          <D.DownloadSectionInner>
            <D.SectionHeaderRow>
              <h2 id="filefairy-link-heading">설치 없이 웹·API 파일 변환</h2>
              <D.VersionChip href={FILEFAIRY_URL} target="_blank" rel="noopener noreferrer">
                333개 포맷
              </D.VersionChip>
            </D.SectionHeaderRow>
            <D.SectionDescription>
              로컬 데스크탑 앱 외에 영상·오디오·CAD·카메라 RAW·36개 언어 OCR 등 13개 분류 333개 포맷 변환이
              필요하다면 FileFairy 웹 서비스와 OpenAPI 3.1 REST API·MCP로 바로 실행할 수 있습니다.
            </D.SectionDescription>
            <D.CtaRow>
              <D.SecondaryActionPill href={FILEFAIRY_URL} target="_blank" rel="noopener noreferrer">
                <span>FileFairy 웹 서비스 열기</span>
                <ArrowRightGlyph size={15} />
              </D.SecondaryActionPill>
              <D.SecondaryActionPill
                href={FILEFAIRY_SITE_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                FileFairy 프로젝트 사이트
              </D.SecondaryActionPill>
              <D.SecondaryActionPill
                href={`${CONSORS_OFFICE_REPO_URL}/blob/main/docs/DEVELOPMENT.md`}
                target="_blank"
                rel="noopener noreferrer"
              >
                소스에서 직접 빌드하기
              </D.SecondaryActionPill>
            </D.CtaRow>
          </D.DownloadSectionInner>
        </D.DownloadSectionBand>
      </main>

      <S.SurfaceFooter>
        <S.FooterInner>
          <S.FooterBrand>
            <div>
              <BrandMark />
              <span>{COMPANY_SURFACE.name}</span>
            </div>
            <p>일상의 문턱을 낮추는 소프트웨어를 만듭니다.</p>
          </S.FooterBrand>
          {COMPANY_FOOTER_LINK_GROUPS.map((group) => (
            <S.FooterGroup as="nav" key={group.id} aria-label={group.title}>
              <h2>{group.title}</h2>
              {group.links.map((link) => (
                <a key={link.label} href={resolveCompanySubpageFooterHref(link.href, companyUrl)}>
                  {link.label}
                </a>
              ))}
            </S.FooterGroup>
          ))}
        </S.FooterInner>
        <Sec.FooterWordmarkBanner aria-hidden="true">
          <p className="footerWordmarkText">{COMPANY_SURFACE.name}</p>
        </Sec.FooterWordmarkBanner>
        <S.FooterBottomBar>
          <span>© {CONFIG.since} {COMPANY_SURFACE.name}</span>
          <span>ConsorsOffice · FileFairy · EasySubway · AquilaLog</span>
        </S.FooterBottomBar>
      </S.SurfaceFooter>
    </S.CompanySurface>
  )
}

export default CompanyDownloadPageView
