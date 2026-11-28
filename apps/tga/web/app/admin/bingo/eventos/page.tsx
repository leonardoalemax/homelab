"use client";

import { useCallback, useEffect, useState } from "react";
import FaIcon from "@/components/FaIcon";
import IconPicker from "@/components/IconPicker";
import { api, errMsg } from "@/lib/api";

type Ev = { id: number; label: string; description: string; icon: string; happened: boolean; happenedAt: string | null; cards: number };
type Alert = { id: number; cardCode: string; line: string; name: string; username: string; event: string };

export default function Eventos() {
  const [events, setEvents] = useState<Ev[]>([]);
  const [cardSize, setCardSize] = useState(25);
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<"all" | "happened" | "waiting">("all");
  const [error, setError] = useState("");
  const [flash, setFlash] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editIcon, setEditIcon] = useState("");

  const load = useCallback(
    () =>
      api<{ events: Ev[]; cardSize: number }>("/admin/bingo/events")
        .then((r) => {
          setEvents(r.events);
          setCardSize(r.cardSize);
        })
        .catch((e) => setError(errMsg(e))),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  const alertCount = () => api<Alert[]>("/admin/bingo/alerts").then((a) => a);

  async function toggle(e: Ev) {
    setError("");
    setFlash(null);
    try {
      const before = (await alertCount()).length;
      await api(`/admin/bingo/events/${e.id}`, { method: "PUT", body: { happened: !e.happened } });
      await load();
      if (!e.happened) {
        // o servidor detecta bingos ao marcar; mostra aqui se saiu algum novo
        await new Promise((r) => setTimeout(r, 300));
        const after = await alertCount();
        const fresh = after.slice(0, after.length - before);
        if (fresh.length > 0) {
          setFlash({
            kind: "ok",
            text: "🎉 BINGO! " + fresh.map((a) => `${a.name} fechou ${a.line} (cartela #${a.cardCode})`).join(" · "),
          });
        }
      }
    } catch (err) {
      setError(errMsg(err));
    }
  }

  async function add(ev: React.FormEvent) {
    ev.preventDefault();
    setError("");
    // uma linha por evento; depois de " | " vem a descrição (opcional) que aparece como tooltip na cartela
    const events = text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const i = l.indexOf("|");
        return i < 0 ? { label: l, description: "" } : { label: l.slice(0, i).trim(), description: l.slice(i + 1).trim() };
      });
    if (events.length === 0) return;
    try {
      await api("/admin/bingo/events", { method: "POST", body: { events } });
      setText("");
      load();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  async function run(fn: () => Promise<unknown>) {
    setError("");
    try {
      await fn();
      load();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  const happened = events.filter((e) => e.happened).length;
  const shown = events.filter((e) => (filter === "all" ? true : filter === "happened" ? e.happened : !e.happened));

  return (
    <>
      <form className="card" onSubmit={add}>
        <h2>Cadastrar eventos</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Coisas que podem acontecer na premiação. Escreva <b>um por linha</b>. Cada cartela sorteia {cardSize} deles,
          então cadastre bem mais que {cardSize} para as cartelas ficarem diferentes entre si.
        </p>
        <p className="muted" style={{ marginTop: 0 }}>
          Opcional: coloque uma <b>descrição</b> depois de uma barra (<code>|</code>). Ela aparece como dica quando o usuário
          passa o mouse ou toca na casa da cartela. Exemplo: <code>Alguém chora no discurso | vale lágrima de verdade, não só voz embargada</code>
        </p>
        <textarea
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"Alguém chora no discurso | vale lágrima de verdade\nGeoff Keighley faz uma piada ruim\nUm anúncio de jogo novo"}
          aria-label="Novos eventos"
        />
        <div className="row" style={{ marginTop: ".5rem" }}>
          <button type="submit">Adicionar eventos</button>
          <span className="muted">
            {events.length} cadastrados{events.length < cardSize && ` · faltam ${cardSize - events.length} para o mínimo de ${cardSize}`}
          </span>
        </div>
      </form>

      {error && <div className="msg err">{error}</div>}
      {flash && <div className={`msg ${flash.kind}`}>{flash.text}</div>}

      <div className="card">
        <div className="row" style={{ marginBottom: ".75rem" }}>
          <div className="grow">
            <h2 style={{ margin: 0 }}>Marcar o que aconteceu</h2>
            <span className="muted">
              {happened}/{events.length} aconteceram. Marcar aqui marca nas cartelas ativas na hora e avisa se alguém fizer bingo.
            </span>
          </div>
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} style={{ width: "auto" }} aria-label="Filtro">
            <option value="all">Todos</option>
            <option value="waiting">Ainda não aconteceram</option>
            <option value="happened">Já aconteceram</option>
          </select>
        </div>
        {shown.map((e) => (
          <div key={e.id} className={`nominee event-row ${e.happened ? "winner" : ""}`}>
            <button
              type="button"
              className={`pickbtn ${e.happened ? "predict on" : ""}`}
              aria-pressed={e.happened}
              aria-label={`${e.happened ? "Desmarcar" : "Marcar"}: ${e.label}`}
              title={e.happened ? "Aconteceu (clique para desmarcar)" : "Marcar como aconteceu"}
              onClick={() => toggle(e)}
            >
              {e.happened ? "✓" : ""}
            </button>
            <span className="name">
              {editing === e.id ? (
                <form
                  className="row"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    run(async () => {
                      await api(`/admin/bingo/events/${e.id}`, { method: "PUT", body: { label: editLabel, description: editDesc, icon: editIcon } });
                      setEditing(null);
                    });
                  }}
                >
                  <input value={editLabel} onChange={(ev) => setEditLabel(ev.target.value)} maxLength={120} autoFocus aria-label="Nome do evento" />
                  <textarea
                    rows={2}
                    value={editDesc}
                    onChange={(ev) => setEditDesc(ev.target.value)}
                    maxLength={500}
                    placeholder="Descrição (opcional): aparece como dica na cartela"
                    aria-label="Descrição do evento"
                    style={{ flexBasis: "100%" }}
                  />
                  <div style={{ flexBasis: "100%" }}>
                    <IconPicker value={editIcon} onChange={setEditIcon} />
                  </div>
                  <button type="submit" className="small">salvar</button>
                  <button type="button" className="ghost small" onClick={() => setEditing(null)}>cancelar</button>
                </form>
              ) : (
                <>
                  <FaIcon icon={e.icon} className="ev-icon" />
                  {e.label} <span className="muted">· em {e.cards} cartela{e.cards === 1 ? "" : "s"}</span>
                  {e.description && <div className="muted small-note" style={{ whiteSpace: "pre-wrap" }}>ⓘ {e.description}</div>}
                </>
              )}
            </span>
            {editing !== e.id && (
              <>
                <button className="ghost small" onClick={() => { setEditing(e.id); setEditLabel(e.label); setEditDesc(e.description); setEditIcon(e.icon); }}>editar</button>
                <button
                  className="danger small"
                  disabled={e.cards > 0}
                  title={e.cards > 0 ? "Já está em cartelas" : "Excluir"}
                  onClick={() => run(() => api(`/admin/bingo/events/${e.id}`, { method: "DELETE" }))}
                >
                  excluir
                </button>
              </>
            )}
          </div>
        ))}
        {shown.length === 0 && <p className="muted" style={{ margin: 0 }}>Nenhum evento aqui.</p>}
      </div>
    </>
  );
}
