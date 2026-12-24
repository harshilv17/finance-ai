"use client";

import { useEffect, useState } from "react";

export type Theme = "dark" | "light";

const current = (): Theme => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

export function setTheme(t: Theme) {
  if (t === "light") document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
  try {
    localStorage.setItem("fa:theme", t);
  } catch {}
}

/** Canvas charts can't read CSS variables, so they need to know when the theme changes. */
export function useTheme(): Theme {
  const [t, setT] = useState<Theme>("dark");
  useEffect(() => {
    setT(current());
    const o = new MutationObserver(() => setT(current()));
    o.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => o.disconnect();
  }, []);
  return t;
}

/** A token's current value as a colour string, e.g. token("panel", 0.5). */
export const token = (name: string, alpha = 1) =>
  `rgba(${getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim().split(/\s+/).join(", ")}, ${alpha})`;
