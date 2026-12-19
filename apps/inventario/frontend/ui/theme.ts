"use client";

import { useCallback, useEffect, useState } from "react";
import { THEME_KEY } from "./themeScript";

export type Theme = "light" | "dark";

function current(): Theme {
  return typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

/** Tema atual e como trocá-lo (grava no localStorage e no data-theme do <html>). */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setState] = useState<Theme>("light");
  useEffect(() => setState(current()), []);
  const setTheme = useCallback((t: Theme) => {
    document.documentElement.dataset.theme = t;
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch {
      // modo privado sem storage: vale só para esta aba
    }
    setState(t);
  }, []);
  return [theme, setTheme];
}
