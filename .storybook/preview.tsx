import type { Preview } from "@storybook/react"
import React from "react"
import { ThemeProvider } from "src/styles/ThemeProvider"

const preview: Preview = {
  globalTypes: {
    scheme: {
      name: "Theme",
      defaultValue: "light",
      toolbar: {
        icon: "mirror",
        items: [{ value: "light", title: "Light" }],
      },
    },
  },
  decorators: [
    (Story) => (
      <ThemeProvider scheme="light">
        <div
          style={{
            width: "100%",
            minHeight: "100vh",
            padding: "2rem",
            background: "var(--aq-page-bg)",
            color: "var(--aq-text)",
          }}
        >
          <Story />
        </div>
      </ThemeProvider>
    ),
  ],
  parameters: {
    layout: "fullscreen",
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    backgrounds: {
      disable: true,
    },
    a11y: {
      test: "error",
    },
  },
}

export default preview
