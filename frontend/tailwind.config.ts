import type { Config } from "tailwindcss";

// Warm graphite for long sessions with dense tables; saffron is the only brand colour; green/red only for price moves.
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Values live in globals.css, one set per theme.
        bg: "rgb(var(--bg) / <alpha-value>)",
        panel: "rgb(var(--panel) / <alpha-value>)",
        border: "rgb(var(--border) / <alpha-value>)",
        paper: "rgb(var(--paper) / <alpha-value>)",
        muted: "rgb(var(--muted) / <alpha-value>)",
        ask: "rgb(var(--ask) / <alpha-value>)", // the band a question sits on
        "ask-line": "rgb(var(--ask-line) / <alpha-value>)",
        brand: "rgb(var(--brand) / <alpha-value>)",
        accent: "rgb(var(--accent) / <alpha-value>)", // up moves
        danger: "rgb(var(--danger) / <alpha-value>)", // down moves
      },
      borderRadius: { DEFAULT: "0.75rem" }, // cards, fields and chips share one soft corner
      fontFamily: {
        display: ["var(--font-display)", "sans-serif"],
        sans: ["var(--font-body)", "sans-serif"],
        mono: ["var(--font-mono)", "monospace"],
      },
    },
  },
  plugins: [],
};
export default config;
