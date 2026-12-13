import type { ReactNode } from "react"
import { StyledWrapper } from "./AboutPage.styles"

type AboutPageViewProps = {
  children: ReactNode
}

export const AboutPageView = ({ children }: AboutPageViewProps) => (
  <StyledWrapper>
    <div className="about-content">{children}</div>
  </StyledWrapper>
)
