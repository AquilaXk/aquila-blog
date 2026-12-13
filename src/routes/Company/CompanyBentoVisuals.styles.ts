import styled from "@emotion/styled"
import { marketingLight as light } from "src/design-system/marketingPalette"

export const BentoStage = styled.div`
  position: relative;
  border-radius: 0.75rem;
  border: 1px solid ${light.gridBorder};
  background: ${light.surfaceScaffold};
  padding: 0.875rem;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(to bottom, black 74%, transparent 100%);
  mask-image: linear-gradient(to bottom, black 74%, transparent 100%);

  @supports not ((mask-image: linear-gradient(black, transparent)) or (-webkit-mask-image: linear-gradient(black, transparent))) {
    padding-bottom: 1.125rem;
  }
`

export const AnimatedListStack = styled.div`
  display: grid;
  gap: 0.5rem;
`

export const AnimatedListItem = styled.div<{ $highlight?: boolean }>`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.625rem 0.8125rem;
  border-radius: 0.6875rem;
  border: 1px solid ${({ $highlight }) => ($highlight ? light.borderBrand : light.gridBorder)};
  background: ${light.surface};
  box-shadow: ${light.cardShadowSm};

  .itemLeft {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-width: 0;
  }

  .itemIcon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 0.5rem;
    flex-shrink: 0;
    background: ${({ $highlight }) => ($highlight ? light.surfaceBrand : light.surfaceSubtle)};
    color: ${({ $highlight }) => ($highlight ? light.onSignature : light.inkPrimary)};
  }

  .itemCopy {
    min-width: 0;
    display: grid;
    gap: 0.1rem;
  }

  .itemTitle {
    color: ${light.inkPrimary};
    font-size: 0.875rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .itemMeta {
    color: ${light.inkMuted};
    font-size: 0.75rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .itemBadge {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.15rem 0.5rem;
    border-radius: 9999px;
    background: ${light.surfaceBrandChrome};
    border: 1px solid ${light.border};
    color: ${light.emerald};
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    font-size: 0.75rem;
    font-weight: 600;
  }
`

export const FileTreeWindow = styled.div`
  border-radius: 0.625rem;
  border: 1px solid ${light.gridBorder};
  background: ${light.surface};
  overflow: hidden;

  .treeHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.45rem 0.75rem;
    border-bottom: 1px solid ${light.gridBorder};
    background: ${light.surfaceSubtle};
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    font-size: 0.75rem;
    font-weight: 600;
    color: ${light.inkSecondary};
  }

  .treeList {
    display: grid;
    padding: 0.45rem 0.625rem;
    gap: 0.25rem;
  }

  .treeRow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.28rem 0.45rem;
    border-radius: 0.375rem;
    color: ${light.inkPrimary};
    font-size: 0.75rem;
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  }

  .treeRow--active {
    background: ${light.surfaceBrand};
    color: ${light.onSignature};
    font-weight: 600;
  }

  .treeName {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
  }

  .treeHint {
    font-size: 0.75rem;
    color: ${light.inkMuted};
  }
`

export const BeamGraphWrap = styled.div`
  position: relative;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.35rem;
  padding: 0.4rem 0.25rem;

  .beamCol {
    display: grid;
    gap: 0.45rem;
  }

  .beamNode {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    padding: 0.35rem 0.6rem;
    border-radius: 0.55rem;
    border: 1px solid ${light.border};
    background: ${light.surface};
    box-shadow: ${light.cardShadowSm};
    color: ${light.inkPrimary};
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .beamHub {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    padding: 0.55rem 0.7rem;
    border-radius: 0.75rem;
    border: 1px solid ${light.borderBrand};
    background: ${light.surfaceBrand};
    color: ${light.onSignature};
    box-shadow: ${light.bentoShadow};
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    font-size: 0.75rem;
    font-weight: 700;
  }

  .beamConnectorSvg {
    width: 100%;
    height: 2.5rem;
    color: ${light.accent};
  }
`

export const MagicTerminal = styled.div`
  border-radius: 0.6875rem;
  border: 1px solid ${light.terminalBorder};
  background: ${light.terminalBg};
  overflow: hidden;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;

  .termBar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.45rem 0.75rem;
    border-bottom: 1px solid ${light.terminalHeaderBorder};
  }

  .termDots {
    display: flex;
    gap: 0.35rem;

    span {
      width: 0.5rem;
      height: 0.5rem;
      border-radius: 9999px;
      background: ${light.terminalDot};
    }
  }

  .termTitle {
    color: ${light.terminalMuted};
    font-size: 0.75rem;
  }

  .termBody {
    display: grid;
    gap: 0.3rem;
    padding: 0.6875rem 0.875rem;
    font-size: 0.75rem;
    line-height: 1.5;
  }

  .termRow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    color: ${light.terminalText};
  }

  .termOk {
    color: ${light.terminalEmerald};
    font-weight: 600;
  }

  .termDeny {
    color: ${light.terminalRose};
    font-weight: 600;
  }
`

export const UptimePanel = styled.div`
  display: grid;
  gap: 0.65rem;
  padding: 0.75rem;
  border-radius: 0.625rem;
  border: 1px solid ${light.gridBorder};
  background: ${light.surface};

  .uptimeHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    font-size: 0.75rem;
    font-weight: 600;
    color: ${light.inkPrimary};
  }

  .uptimePill {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.125rem 0.5rem;
    border-radius: 9999px;
    border: 1px solid ${light.border};
    background: ${light.surfaceScaffold};
    color: ${light.emerald};
    font-size: 0.75rem;
  }

  .uptimeBars {
    display: grid;
    grid-template-columns: repeat(16, minmax(0, 1fr));
    gap: 0.22rem;
    height: 1.375rem;
  }

  .uptimeBar {
    border-radius: 0.2rem;
    background: ${light.emerald};
    opacity: 0.86;
  }

  .uptimeBar--standby {
    background: ${light.accent};
    opacity: 0.55;
  }

  .uptimeMeta {
    display: flex;
    justify-content: space-between;
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    font-size: 0.75rem;
    color: ${light.inkMuted};
  }
`

export const QualityGateGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem;
`

export const QualityGateCell = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.55rem 0.75rem;
  border-radius: 0.625rem;
  border: 1px solid ${light.gridBorder};
  background: ${light.surface};

  .gateLeft {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
    color: ${light.inkPrimary};
    font-size: 0.75rem;
    font-weight: 600;
  }

  .gateStatus {
    flex-shrink: 0;
    color: ${light.emerald};
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    font-size: 0.75rem;
    font-weight: 700;
  }
`
