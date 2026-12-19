import type { Preview } from "@storybook/nextjs-vite";
import { fontVariables } from "../ui/fonts";
import "../ui/tokens.css";
import "../ui/ui.css";

const preview: Preview = {
  globalTypes: {
    theme: {
      description: "Tema claro ou escuro",
      toolbar: {
        title: "Tema",
        icon: "mirror",
        items: [
          { value: "light", title: "Claro" },
          { value: "dark", title: "Escuro" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { theme: "light" },
  decorators: [
    (Story, ctx) => {
      // o tema mora no <html>, como no app
      document.documentElement.dataset.theme = ctx.globals.theme === "dark" ? "dark" : "light";
      document.documentElement.classList.add(...fontVariables.split(" "));
      return (
        <div style={{ minHeight: "100vh", boxSizing: "border-box", padding: 32, background: "var(--bg)", color: "var(--text)", fontFamily: "var(--font-body)", fontSize: 14, lineHeight: 1.45 }}>
          <Story />
        </div>
      );
    },
  ],
  parameters: {
    layout: "fullscreen",
    controls: { expanded: true },
  },
};

export default preview;
