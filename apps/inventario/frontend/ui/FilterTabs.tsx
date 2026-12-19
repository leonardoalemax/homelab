"use client";

export type FilterTab<T extends string> = { value: T; label: string; count?: number | null; tone?: "warn" };

/** Abas de filtro em pílula com contagem opcional (ex.: status do backlog). */
export function FilterTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: FilterTab<T>[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="ui-tabs" role="group" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          className={`ui-tab ${t.tone ? `ui-tab--${t.tone}` : ""}`}
          aria-pressed={t.value === value}
          onClick={() => onChange(t.value)}
        >
          {t.label}
          {t.count != null ? <span className="ui-tab__count">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
