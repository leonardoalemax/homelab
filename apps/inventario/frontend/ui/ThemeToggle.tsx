"use client";

import { SegmentedControl } from "./SegmentedControl";
import { useTheme, type Theme } from "./theme";

/** Seletor Claro / Escuro; a escolha fica salva no navegador. */
export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  return (
    <SegmentedControl<Theme>
      label="Tema"
      value={theme}
      onChange={setTheme}
      options={[
        { value: "light", label: "Claro", icon: "sun" },
        { value: "dark", label: "Escuro", icon: "moon" },
      ]}
    />
  );
}
