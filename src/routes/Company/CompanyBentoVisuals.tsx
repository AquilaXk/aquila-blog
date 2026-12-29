import type { CompanyFeatureCardId } from "src/routes/Company/CompanyPageModel"
import { CheckGlyph, CompanyVectorIcon, type CompanyIconName } from "src/routes/Company/CompanyIcons"
import {
  AnimatedListItem,
  AnimatedListStack,
  BeamGraphWrap,
  BentoStage,
  FileTreeWindow,
  MagicTerminal,
  QualityGateCell,
  QualityGateGrid,
  UptimePanel,
} from "src/routes/Company/CompanyBentoVisuals.styles"

const ROUTE_ITEMS: readonly {
  icon: CompanyIconName
  title: string
  meta: string
  badge: string
  highlight?: boolean
}[] = [
  {
    icon: "train-front",
    title: "강남역 2호선 → 승강기 B1·B2 직결",
    meta: "계단 우회 0회 · 최단 무장애 동선",
    badge: "0cm",
    highlight: true,
  },
  {
    icon: "accessibility",
    title: "9-2번 칸 승차 · 넓은 승강장 간격",
    meta: "역사 편의시설 실측 좌표 반영",
    badge: "Verified",
  },
]

const LOCAL_FILES: readonly { icon: CompanyIconName; name: string; size: string; active?: boolean }[] = [
  { icon: "file-text", name: "proposal.hwpx", size: "hwp2x", active: true },
  { icon: "table-2", name: "metrics-q4.xlsx", size: "528 Fn" },
  { icon: "presentation", name: "deck-2026.pptx", size: "0B Sent" },
]

const QUALITY_GATES: readonly { icon: CompanyIconName; label: string; status: string }[] = [
  { icon: "accessibility", label: "axe A11y", status: "PASS" },
  { icon: "layers", label: "Bundle Budget", status: "OK" },
  { icon: "git-branch", label: "OpenAPI 3.1", status: "SYNC" },
  { icon: "terminal", label: "Playwright E2E", status: "PASS" },
]

const UPTIME_SLOTS = Array.from({ length: 16 }, (_, idx) => idx)

const AccessibilityBentoStage = () => (
  <BentoStage aria-hidden="true">
    <AnimatedListStack>
      {ROUTE_ITEMS.map((item) => (
        <AnimatedListItem key={item.title} $highlight={item.highlight}>
          <div className="itemLeft">
            <span className="itemIcon">
              <CompanyVectorIcon name={item.icon} size={14} strokeWidth={2} />
            </span>
            <div className="itemCopy">
              <span className="itemTitle">{item.title}</span>
              <span className="itemMeta">{item.meta}</span>
            </div>
          </div>
          <span className="itemBadge">
            <CheckGlyph size={11} />
            <span>{item.badge}</span>
          </span>
        </AnimatedListItem>
      ))}
    </AnimatedListStack>
  </BentoStage>
)

const LocalEngineBentoStage = () => (
  <BentoStage aria-hidden="true">
    <FileTreeWindow>
      <div className="treeHeader">
        <span>vault/workspace</span>
        <span>Offline</span>
      </div>
      <div className="treeList">
        {LOCAL_FILES.map((file) => (
          <div key={file.name} className={file.active ? "treeRow treeRow--active" : "treeRow"}>
            <span className="treeName">
              <CompanyVectorIcon name={file.icon} size={13} strokeWidth={1.9} />
              <span>{file.name}</span>
            </span>
            <span className="treeHint">{file.size}</span>
          </div>
        ))}
      </div>
    </FileTreeWindow>
  </BentoStage>
)

const SandboxConvertBentoStage = () => (
  <BentoStage aria-hidden="true">
    <BeamGraphWrap>
      <div className="beamCol">
        <span className="beamNode">333 Formats</span>
        <span className="beamNode">HWPX / PDF</span>
      </div>
      <svg className="beamConnectorSvg" viewBox="0 0 60 40" fill="none" aria-hidden="true" focusable="false">
        <path d="M0 10C22 10 38 20 60 20" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />
        <path d="M0 30C22 30 38 20 60 20" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.5" />
      </svg>
      <div className="beamHub">
        <CompanyVectorIcon name="cpu" size={16} strokeWidth={1.9} />
        <span>Sandbox</span>
      </div>
      <svg className="beamConnectorSvg" viewBox="0 0 60 40" fill="none" aria-hidden="true" focusable="false">
        <path d="M0 20C22 20 38 20 60 20" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.5" />
      </svg>
      <span className="beamNode">
        <CheckGlyph size={12} />
        <span>Wipe</span>
      </span>
    </BeamGraphWrap>
  </BentoStage>
)

const ResilienceBentoStage = () => (
  <BentoStage aria-hidden="true">
    <MagicTerminal>
      <div className="termBar">
        <div className="termDots">
          <span />
          <span />
          <span />
        </div>
        <span className="termTitle">preflight-guard</span>
      </div>
      <div className="termBody">
        <div className="termRow">
          <span>$ header.probe(magicBytes, max100MP)</span>
          <span className="termOk">PASS</span>
        </div>
        <div className="termRow">
          <span>$ net.unfurl(privateCidrBlocklist)</span>
          <span className="termDeny">FAIL-CLOSED</span>
        </div>
      </div>
    </MagicTerminal>
  </BentoStage>
)

const OperationsBentoStage = () => (
  <BentoStage aria-hidden="true">
    <UptimePanel>
      <div className="uptimeHeader">
        <span>Static · Container Deploy</span>
        <span className="uptimePill">
          <CheckGlyph size={11} />
          <span>200 OK</span>
        </span>
      </div>
      <div className="uptimeBars">
        {UPTIME_SLOTS.map((slot) => (
          <span
            key={slot}
            className={slot >= 12 ? "uptimeBar uptimeBar--standby" : "uptimeBar"}
          />
        ))}
      </div>
      <div className="uptimeMeta">
        <span>CI Gate Passed</span>
        <span>Live Verified</span>
      </div>
    </UptimePanel>
  </BentoStage>
)

const QualityBentoStage = () => (
  <BentoStage aria-hidden="true">
    <QualityGateGrid>
      {QUALITY_GATES.map((gate) => (
        <QualityGateCell key={gate.label}>
          <span className="gateLeft">
            <CompanyVectorIcon name={gate.icon} size={14} strokeWidth={1.9} />
            <span>{gate.label}</span>
          </span>
          <span className="gateStatus">{gate.status}</span>
        </QualityGateCell>
      ))}
    </QualityGateGrid>
  </BentoStage>
)

export const renderMagicBentoStage = (id: CompanyFeatureCardId) => {
  switch (id) {
    case "accessibility":
      return <AccessibilityBentoStage />
    case "local-engine":
      return <LocalEngineBentoStage />
    case "sandbox-convert":
      return <SandboxConvertBentoStage />
    case "resilience":
      return <ResilienceBentoStage />
    case "operations":
      return <OperationsBentoStage />
    case "quality":
      return <QualityBentoStage />
    default: {
      const _exhaustive: never = id
      return _exhaustive
    }
  }
}
