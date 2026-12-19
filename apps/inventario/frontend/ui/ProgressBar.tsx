export type Segment = { value: number; tone: "ok" | "bad" | "info" | "warn" | "rest"; label: string };

/** Barra dividida em segmentos proporcionais (ex.: terminados, abandonados, na fila). */
export function ProgressBar({ segments, height = 10, legend = false }: { segments: Segment[]; height?: number; legend?: boolean }) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const shown = segments.filter((s) => s.value > 0);
  return (
    <div className="ui-progress">
      <div className="ui-progress__bar" role="img" aria-label={segments.map((s) => `${s.value} ${s.label}`).join(", ")} style={{ height }}>
        {total === 0 ? <span className="ui-progress__seg ui-progress__seg--rest" style={{ flex: 1 }} /> : null}
        {shown.map((s) => (
          <span key={s.label} className={`ui-progress__seg ui-progress__seg--${s.tone}`} style={{ flex: s.value }} />
        ))}
      </div>
      {legend ? (
        <div className="ui-progress__legend" aria-hidden="true">
          {segments.map((s) => (
            <span key={s.label}>
              <i className={`ui-progress__dot ui-progress__seg--${s.tone}`} />
              {s.value} {s.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
