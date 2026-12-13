import type React from "react"
import { marketingLight as light } from "src/design-system/marketingPalette"

export const MagicAndroidHardwareChrome: React.FC = () => (
  <svg
    className="androidHardwareChrome"
    viewBox="0 0 400 816"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    focusable="false"
  >
    <rect x="394" y="162" width="3.5" height="102" rx="1.75" fill={light.deviceOuterFill} />
    <rect x="394" y="309" width="3.5" height="53" rx="1.75" fill={light.deviceOuterFill} />
    <rect
      x="170"
      y="9"
      width="60"
      height="4"
      rx="2"
      fill={light.deviceCameraInner}
      fillOpacity="0.45"
    />
    <circle cx="200" cy="26" r="8.5" fill={light.deviceCameraOuter} fillOpacity="0.22" />
    <circle cx="200" cy="26" r="4.2" fill={light.deviceCameraInner} fillOpacity="0.6" />
  </svg>
)
