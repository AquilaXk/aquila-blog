import type { Preview } from "@storybook/react"
import React from "react"
import { ThemeProvider } from "src/layouts/RootLayout/ThemeProvider"

const preview: Preview = {
  globalTypes: {
    scheme: {
      name: "Theme",
      defaultValue: "light",
      toolbar: {
        icon: "mirror",
        items: [
          { value: "light", title: "Light" },
          { value: "dark", title: "Dark" },
        ],
      },
    },
  },
  decorators: [
    (Story, context) => (
      <ThemeProvider scheme={context.globals.scheme === "dark" ? "dark" : "light"}>
        <div style={{ width: "100%", minHeight: "100vh", padding: "2rem" }}>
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
