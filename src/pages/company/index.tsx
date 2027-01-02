import type { GetStaticProps } from "next"
import Head from "next/head"
import Link from "next/link"
import { useEffect } from "react"
import { useLanguage } from "src/libs/language"
import { resolvePublicSurfaceUrl } from "src/libs/publicSurfaceUrl"
import type { NextPageWithLayout } from "../../types"

type CompanyRedirectPageProps = {
  canonicalUrl: string
}

export const getStaticProps: GetStaticProps<CompanyRedirectPageProps> = async () => ({
  props: {
    canonicalUrl: resolvePublicSurfaceUrl("company", undefined),
  },
})

const CompanyRedirectPage: NextPageWithLayout<CompanyRedirectPageProps> = ({ canonicalUrl }) => {
  const { language } = useLanguage()
  const isEn = language === "en"

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.location.replace("/projects")
    }
  }, [])

  return (
    <>
      <Head>
        <title>{isEn ? "Projects | Aquila Software" : "프로젝트들 | Aquila Software"}</title>
        <meta name="robots" content="noindex, follow" />
        <link rel="canonical" href={canonicalUrl} />
        <meta httpEquiv="refresh" content="0;url=/projects" />
      </Head>
      <main
        id="main-content"
        tabIndex={-1}
        style={{
          maxWidth: "40rem",
          margin: "4rem auto",
          padding: "2rem 1.5rem",
          textAlign: "center",
          color: "var(--aq-text)",
        }}
      >
        <h1 style={{ fontSize: "1.5rem", fontWeight: 700, marginBottom: "0.75rem" }}>
          {isEn ? "Moving to Projects" : "프로젝트 페이지로 이동 중입니다"}
        </h1>
        <p style={{ color: "var(--aq-muted)", marginBottom: "1.5rem" }}>
          {isEn
            ? "This address now redirects to the canonical Projects showcase."
            : "이 주소는 정본 프로젝트 페이지(/projects)로 통합되었습니다."}
        </p>
        <Link
          href="/projects"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            minHeight: "44px",
            padding: "0.5rem 1.25rem",
            borderRadius: "var(--aq-radius-xs)",
            background: "var(--aq-accent)",
            color: "var(--aq-on-accent)",
            fontWeight: 600,
            textDecoration: "none",
          }}
        >
          {isEn ? "Go to Projects →" : "프로젝트 페이지로 바로 이동 →"}
        </Link>
      </main>
    </>
  )
}

export default CompanyRedirectPage
