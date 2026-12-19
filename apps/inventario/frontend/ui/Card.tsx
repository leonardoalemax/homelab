import type { ReactNode } from "react";

/** Painel branco com borda e sombra leves. title/actions formam o cabeçalho. */
export function Card({
  title,
  note,
  actions,
  children,
  className = "",
  padded = true,
}: {
  title?: ReactNode;
  note?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section className={`ui-card ${padded ? "ui-card--padded" : ""} ${className}`}>
      {title || actions ? (
        <header className="ui-card__head">
          {title ? <h2 className="ui-card__title">{title}</h2> : null}
          {note ? <span className="ui-card__note">{note}</span> : null}
          {actions ? <div className="ui-card__actions">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/** Número em destaque com rótulo e nota. */
export function StatCard({ value, label, note, tone }: { value: ReactNode; label: ReactNode; note?: ReactNode; tone?: "info" | "ok" | "bad" | "warn" }) {
  return (
    <div className="ui-card ui-stat">
      <div className={`ui-stat__value ${tone ? `ui-tone-${tone}` : ""}`}>{value}</div>
      <div className="ui-stat__label">{label}</div>
      {note ? <div className="ui-stat__note">{note}</div> : null}
    </div>
  );
}
