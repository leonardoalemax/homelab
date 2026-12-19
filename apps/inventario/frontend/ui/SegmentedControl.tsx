"use client";

import { Icon, type IconName } from "./Icon";

export type SegmentOption<T extends string> = { value: T; label: string; icon?: IconName };

/** Botões juntos em pílula, um ativo por vez (vista lista/capas, tema, tipo…). */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="ui-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="ui-seg__opt" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.icon ? <Icon name={o.icon} size={15} /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}
