import type { Config } from "tailwindcss";

// Dusk after the closing bell: indigo ink, saffron for the brand, mint/coral only for price moves.
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0E0B1F",
        panel: "#17132E",
        border: "#2A2447",
        paper: "#EDE8F5",
        muted: "#8A84A3",
        brand: "#FFB224",
        accent: "#5BE3A8", // up moves
        danger: "#FF6B5B", // down moves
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
