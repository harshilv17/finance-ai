import type { Config } from "tailwindcss";

// Warm graphite for long sessions with dense tables; saffron is the only brand colour; green/red only for price moves.
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#121212",
        panel: "#1B1B1A",
        border: "#2C2B29",
        paper: "#ECE9E3",
        muted: "#8F8B84",
        brand: "#F0A73A",
        accent: "#3FBF8A", // up moves
        danger: "#E2614F", // down moves
      },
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
