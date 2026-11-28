"use client";

import { useEffect, useState } from "react";
import FaIcon from "@/components/FaIcon";
import { api, errMsg } from "@/lib/api";

type RuleEvent = { id: number; label: string; description: string; icon: string; happened: boolean; happenedAt: string | null };

// Todos os eventos do bingo e se já aconteceram; os que têm descrição mostram a regra num tooltip no hover. Público, atualiza sozinho.
export default function RuleEvents() {
  const [events, setEvents] = useState<RuleEvent[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<RuleEvent[]>("/bingo/events")
        .then((d) => alive && setEvents(d))
        .catch((e) => alive && setError(errMsg(e)));
    load();
    const t = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  if (!events) return <p className="muted" style={{ margin: 0 }}>{error || "Carregando…"}</p>;
  if (events.length === 0) return <p className="muted" style={{ margin: 0 }}>O organizador ainda não cadastrou os eventos.</p>;

  const happened = events.filter((e) => e.happened).length;
  const withRule = events.some((e) => e.description);
  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>
        {happened} de {events.length} já aconteceram.
        {withRule && " Passe o mouse (ou toque) nos eventos com ⓘ para ver a regra deles."}
      </p>
      <ul className="plain rule-events">
        {events.map((e) => (
          <li
            key={e.id}
            className={`${e.happened ? "happened" : ""} ${e.description ? "has-rule" : ""}`.trim()}
            tabIndex={e.description ? 0 : undefined}
            aria-describedby={e.description ? `rule-${e.id}` : undefined}
          >
            <div className="cat-head">
              <b>
                <FaIcon icon={e.icon} className="rule-icon" />
                {e.label}
                {e.description && (
                  <>
                    {" "}
                    <span className="rule-i" aria-hidden>i</span>
                  </>
                )}
              </b>
              {e.happened ? <span className="badge done">✓ aconteceu</span> : <span className="badge">ainda não</span>}
            </div>
            {e.description && (
              <div className="rule-tip" role="tooltip" id={`rule-${e.id}`}>
                <b>{e.label}</b>
                <span>{e.description}</span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
