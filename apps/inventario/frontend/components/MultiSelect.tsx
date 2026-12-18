"use client";

import { useEffect, useRef, useState } from "react";

/** Dropdown com checkboxes. Nada marcado = sem filtro ("Todos os …"). */
export function MultiSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = (o: string) => onChange(value.includes(o) ? value.filter((v) => v !== o) : [...value, o]);
  // valores vindos da URL que não estão mais nas opções continuam visíveis para poder desmarcar
  const all = [...options, ...value.filter((v) => !options.includes(v))];
  const summary = value.length === 0 ? label : value.length <= 2 ? value.join(", ") : `${value.length} selecionados`;

  return (
    <div className="multi" ref={ref}>
      <button type="button" className={`multi-btn ${value.length ? "active" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>{summary}</span>
        <span className="caret">▾</span>
      </button>
      {open ? (
        <div className="multi-menu" role="listbox" aria-multiselectable>
          {all.map((o) => (
            <label key={o} className="multi-opt">
              <input type="checkbox" checked={value.includes(o)} onChange={() => toggle(o)} />
              <span>{o}</span>
            </label>
          ))}
          {value.length ? (
            <button type="button" className="linklike multi-clear" onClick={() => onChange([])}>
              limpar
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
