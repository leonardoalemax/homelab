"use client";

import { useEffect, useState } from "react";
import { api, fmtHours, type Game } from "@/lib/api";
import { Button, KeyCard, Modal, Pill, SearchField } from "@/ui";

type Result = {
  id: number;
  name: string;
  url: string | null;
  platforms: string[];
  cover_url: string | null;
  hours: number | null;
  hours_from_parent: boolean;
  release_date: string | null;
};

type SearchReply = { results: Result[]; offline: boolean; error?: string };

// título da loja → busca no IGDB (sem ™ nem sufixos de console/edição)
const searchText = (t: string) =>
  t
    .replace(/[™®©]/g, "")
    .replace(/\s*[-–—:]?\s*nintendo switch( 2)? edition\s*$/i, "")
    .replace(/\s*[-–—:(]?\s*(ps4\s*(&|and|e)\s*ps5|ps5\s*(&|and|e)\s*ps4|ps4|ps5)\s*\)?\s*$/i, "")
    .trim();

/**
 * Modal que busca o jogo no IGDB e liga o escolhido ao jogo do inventário.
 * others: outros itens da coleção do mesmo grupo do backlog, ligados junto.
 */
export function IgdbLinkModal({
  game,
  others = [],
  onClose,
  onLinked,
}: {
  game: Game;
  others?: Game[];
  onClose: () => void;
  onLinked: (g: Game) => void;
}) {
  const subtitle = (
    <>
      <strong>{game.title}</strong> · {game.platforms.join(", ")}
      {others.length ? ` (+ ${others.length} ${others.length === 1 ? "cópia" : "cópias"}: ${others.map((o) => o.title).join(", ")})` : null}
      {game.igdb_id ? (
        <>
          {" "}
          · ligado a{" "}
          <a href={game.igdb_url ?? undefined} target="_blank" rel="noreferrer">
            {game.igdb_name ?? `#${game.igdb_id}`}
          </a>
        </>
      ) : (
        " · sem ligação"
      )}
    </>
  );
  return (
    <IgdbPickModal
      name={game.title}
      platform={game.platforms[0]}
      currentId={game.igdb_id}
      subtitle={subtitle}
      note="Ao escolher, o tempo pra terminar passa a ser o do IGDB (quando ele tiver)."
      onClose={onClose}
      onPick={async (igdbId) => {
        for (const g of [game, ...others]) {
          const updated = await api<Game>(`games/${g.id}/igdb`, { method: "PUT", body: JSON.stringify({ igdb_id: igdbId }) });
          onLinked(updated);
        }
      }}
    />
  );
}

/**
 * Busca no IGDB (por título ou id) e chama onPick com o jogo escolhido (null =
 * desligar). Fecha sozinho quando onPick termina sem erro.
 */
export function IgdbPickModal({
  name,
  platform,
  currentId,
  subtitle,
  note,
  onClose,
  onPick,
}: {
  name: string;
  platform?: string | null;
  currentId: number | null;
  subtitle: React.ReactNode;
  note?: string;
  onClose: () => void;
  onPick: (igdbId: number | null) => Promise<void>;
}) {
  const [q, setQ] = useState(searchText(name).toLowerCase());
  const [results, setResults] = useState<Result[] | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function search(text = q) {
    if (!text.trim()) return;
    setBusy("search");
    setError(null);
    try {
      const res = await api<SearchReply>(`igdb/search?q=${encodeURIComponent(text.trim())}`);
      setResults(res.results);
      setOffline(res.offline ? (res.error ?? "IGDB indisponível") : null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function link(igdbId: number | null) {
    setBusy(igdbId == null ? "unlink" : String(igdbId));
    setError(null);
    try {
      await onPick(igdbId);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  useEffect(() => {
    search();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal
      title="Ligar ao IGDB"
      subtitle={subtitle}
      onClose={onClose}
      width={680}
      footer={
        <>
          <span className="muted small">{note}</span>
          {currentId ? (
            <Button variant="danger" disabled={busy != null} onClick={() => link(null)}>
              {busy === "unlink" ? "Desligando…" : "Desligar"}
            </Button>
          ) : null}
        </>
      }
    >
      <form
        className="modal-search"
        onSubmit={(e) => {
          e.preventDefault();
          search();
        }}
      >
        <SearchField label="Título ou id do IGDB" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Título ou id do IGDB" autoFocus />
        <Button type="submit" variant="secondary" disabled={busy === "search"}>
          {busy === "search" ? "Buscando…" : "Buscar"}
        </Button>
      </form>

      {error ? <p className="error">{error}</p> : null}
      {offline ? (
        <p className="notice small" title={offline}>
          O IGDB não respondeu: mostrando só os jogos que já estão no cache.
        </p>
      ) : null}

      <ul className="igdb-results">
        {results?.length === 0 ? <li className="empty">Nada encontrado. Tente outro título, ou cole o id do jogo (aparece na página dele no igdb.com).</li> : null}
        {(results ?? []).map((r, i) => {
          const current = r.id === currentId;
          return (
            <li key={r.id} className={current ? "current" : ""}>
              <KeyCard compact title={r.name} cover={r.cover_url} platform={r.platforms[0] ?? platform} />
              <div className="igdb-info">
                <div className="igdb-name">
                  {r.name}
                  {r.release_date ? <span className="muted">({new Date(r.release_date).getUTCFullYear()})</span> : null}
                  {i === 0 && !current ? <Pill tone="ok">melhor resultado</Pill> : null}
                  {current ? <Pill tone="ok">ligado agora</Pill> : null}
                </div>
                <div className="muted small">{r.platforms.join(", ") || "sem plataforma"}</div>
                <div className="small">
                  {r.hours ? (
                    <>
                      {fmtHours(r.hours)}
                      {r.hours_from_parent ? <span className="muted"> (do jogo principal)</span> : null}
                    </>
                  ) : (
                    <span className="muted">sem tempo no IGDB</span>
                  )}
                  {r.url ? (
                    <>
                      {" · "}
                      <a href={r.url} target="_blank" rel="noreferrer">
                        ver no IGDB
                      </a>
                    </>
                  ) : null}
                </div>
              </div>
              <Button variant={current ? "secondary" : "primary"} size="sm" disabled={current || busy != null} onClick={() => link(r.id)}>
                {current ? "Ligado" : busy === String(r.id) ? "Ligando…" : "Escolher"}
              </Button>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
