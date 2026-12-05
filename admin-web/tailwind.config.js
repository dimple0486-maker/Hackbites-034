/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter"', '"Space Grotesk"', "system-ui", "sans-serif"],
        display: ['"Space Grotesk"', '"Inter"', "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "SFMono-Regular", "monospace"],
      },
      colors: {
        bg: "var(--bg-canvas)",
        panel: "var(--bg-panel)",
        "panel-solid": "var(--bg-panel-solid)",
        "panel-elevated": "var(--bg-panel-elevated)",
        border: "var(--border-subtle)",
        "border-strong": "var(--border-strong)",
        ink: "var(--text-primary)",
        muted: "var(--text-muted)",
        accent: "var(--accent-cyan)",
        "zone-safe": "var(--zone-safe)",
        "zone-medium": "var(--zone-medium)",
        "zone-high": "var(--zone-high)",
        "zone-restricted": "var(--zone-restricted)",
        "status-working": "var(--status-working)",
        "status-moving": "var(--status-moving)",
        "status-standby": "var(--status-standby)",
        "status-alert": "var(--status-alert)",
        "status-assembled": "var(--status-assembled)",
      },
      boxShadow: {
        glass: "var(--shadow-panel)",
        glow: "var(--shadow-glow)",
      },
    },
  },
  plugins: [],
};
