"use client";

import { Icon, type IconName } from "./Icon";

export type StatusField = "installed" | "finished" | "abandoned";
export type StatusValue = Record<StatusField, boolean>;

const FIELDS: { field: StatusField; label: string; icon: IconName; tone: string }[] = [
  { field: "installed", label: "Instalado", icon: "installed", tone: "info" },
  { field: "finished", label: "Terminado", icon: "check", tone: "ok" },
  { field: "abandoned", label: "Abandonado", icon: "x", tone: "bad" },
];

/**
 * Os três status de um jogo do backlog como botões de ícone liga/desliga.
 * `mixed` marca o que vale para só parte dos itens de um grupo.
 */
export function StatusToggles({
  value,
  onToggle,
  name,
  mixed,
  disabled,
}: {
  value: StatusValue;
  onToggle: (field: StatusField) => void;
  /** Nome do jogo, para os rótulos acessíveis. */
  name?: string;
  mixed?: Partial<Record<StatusField, string>>;
  disabled?: boolean;
}) {
  return (
    <div className="ui-toggles" role="group" aria-label={name ? `Status: ${name}` : "Status"}>
      {FIELDS.map(({ field, label, icon, tone }) => {
        const on = value[field];
        const hint = mixed?.[field];
        return (
          <button
            key={field}
            type="button"
            className={`ui-toggle ui-toggle--${tone}`}
            aria-pressed={on}
            aria-label={label}
            title={hint ? `${label} · ${hint}` : label}
            disabled={disabled}
            onClick={() => onToggle(field)}
          >
            <Icon name={icon} size={16} strokeWidth={2.5} />
          </button>
        );
      })}
    </div>
  );
}
