"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { api, daysUntil, fmtDate, fmtDay, searchKey, type GamePassCatalog, type GamePassGame, type GamePassSync } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { Button, Card, FilterTabs, KeyCard, PageHeader, Pill, PlatformBadge, SearchField, SegmentedControl } from "@/ui";

type Platform = "" | "pc" | "console";
type Show = "" | "leaving" | "owned" | "new";

// "novo": entrou no catálogo nos últimos 30 dias (desde o 1º sync)
const isNew = (g: GamePassGame, firstSync: number) => {
  const t = new Date(g.first_seen_at).getTime();
  return t - firstSync > 86_400_000 && Date.now() - t < 30 * 86_400_000;
};

export default function GamePassPage() {
  const cat = useFetch<GamePassCatalog>("gamepass");
  const sync = useGamePassSync(cat.reload);
  const [q, setQ] = useState("");
  const [platform, setPlatform] = useState<Platform>("");
  const [show, setShow] = useState<Show>("");

  const games = useMemo(() => cat.data?.games ?? [], [cat.data]);
  const firstSync = useMemo(() => Math.min(...games.map((g) => new Date(g.first_seen_at).getTime())), [games]);
  const byPlatform = games.filter((g) => (platform === "pc" ? g.pc : platform === "console" ? g.console : true));
  const counts = {
    leaving: byPlatform.filter((g) => g.leaving_at).length,
    owned: byPlatform.filter((g) => g.game_id != null || g.owned_id != null).length,
    new: byPlatform.filter((g) => isNew(g, firstSync)).length,
  };
  const term = searchKey(q);
  const list = byPlatform.filter(
    (g) =>
      (show === "leaving" ? g.leaving_at : show === "owned" ? g.game_id != null || g.owned_id != null : show === "new" ? isNew(g, firstSync) : true) &&
      (!term || searchKey(g.name).includes(term)),
  );
  const sub = cat.data?.subscription;

  return (
    <>
      <PageHeader
        title="Game Pass"
        subtitle="Catálogo do Game Pass no Brasil. Com a assinatura ativa, os jogos do seu plano entram na coleção como “Game Pass” e saem quando deixam o catálogo."
        actions={
          <Button variant="primary" icon="sync" onClick={sync.start} disabled={sync.running}>
            {sync.running ? "Atualizando…" : "Atualizar catálogo"}
          </Button>
        }
      />

      {sync.status ? <SyncResult st={sync.status} /> : null}
      {sync.error ? <p className="error ttb-msg">{sync.error}</p> : null}
      {cat.error ? <p className="error">{cat.error}</p> : null}

      <Card className="gamepass-sub">
        {sub ? (
          <p>
            <strong>
              {sub.service} {sub.plan}
            </strong>{" "}
            na conta {sub.account}
            {sub.expires_at ? ` · ${sub.auto_renew ? "renova" : "vence"} em ${fmtDate(sub.expires_at, false)}` : ""}. Os jogos do plano estão na coleção como
            “Game Pass”.
          </p>
        ) : (
          <p className="muted">
            Nenhuma assinatura do Game Pass ativa em <Link href="/assinaturas">Assinaturas</Link>: o catálogo aparece aqui, mas nada entra na coleção. A
            extensão do Chrome lê a assinatura no seu perfil em play.xbox.com.
          </p>
        )}
        {cat.data?.synced_at ? <p className="muted small">Catálogo atualizado {fmtDate(cat.data.synced_at)}.</p> : null}
      </Card>

      {games.length ? (
        <>
          <div className="filters trophy-filters">
            <SegmentedControl
              label="Plataforma"
              value={platform}
              onChange={setPlatform}
              options={[
                { value: "", label: "Todos" },
                { value: "pc", label: "PC" },
                { value: "console", label: "Console" },
              ]}
            />
            <FilterTabs
              label="Mostrar"
              value={show}
              onChange={setShow}
              tabs={[
                { value: "", label: "Todos", count: byPlatform.length },
                { value: "leaving", label: "Saindo em breve", count: counts.leaving },
                { value: "new", label: "Novos", count: counts.new },
                { value: "owned", label: "Na coleção", count: counts.owned },
              ]}
            />
            <SearchField label="Buscar jogo" placeholder="Buscar jogo…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <p className="list-meta">
            {list.length} {list.length === 1 ? "jogo" : "jogos"}
          </p>
          <div className="table-card">
            <table className="table games">
              <thead>
                <tr>
                  <th>Jogo</th>
                  <th>Plataformas</th>
                  <th>Coleção</th>
                  <th className="num">Sai do Game Pass</th>
                </tr>
              </thead>
              <tbody>
                {list.map((g) => (
                  <Row key={g.product_id} g={g} fresh={isNew(g, firstSync)} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : !cat.loading && !cat.error ? (
        <Card>
          <p className="muted" style={{ margin: 0 }}>
            Catálogo vazio. Clique em “Atualizar catálogo” (a extensão também atualiza ao sincronizar o Xbox).
          </p>
        </Card>
      ) : null}
    </>
  );
}

function Row({ g, fresh }: { g: GamePassGame; fresh: boolean }) {
  const days = daysUntil(g.leaving_at);
  return (
    <tr>
      <td>
        <div className="game-cell">
          <KeyCard compact title={g.name} cover={g.cover_url} platform={g.pc && !g.console ? "PC" : "Xbox Series X|S"} />
          <div>
            <a className="game-title" href={g.store_url} target="_blank" rel="noreferrer" title="Abrir na loja do Xbox">
              {g.name}
            </a>
            {fresh ? (
              <div className="game-sub">
                <Pill tone="accent">Novo</Pill>
              </div>
            ) : null}
          </div>
        </div>
      </td>
      <td>
        <div className="badges">
          {g.pc ? <PlatformBadge platform="PC" /> : null}
          {g.console ? <PlatformBadge platform="Xbox Series X|S" /> : null}
        </div>
      </td>
      <td>
        <div className="badges">
          {g.game_id != null ? <Link href={`/jogos/${g.game_id}`}>Na coleção</Link> : null}
          {g.owned_id != null ? (
            <Link href={`/jogos/${g.owned_id}`} title="Você também tem uma cópia comprada (Licença)">
              <Pill tone="ok">Comprado</Pill>
            </Link>
          ) : null}
          {g.game_id == null && g.owned_id == null ? <span className="muted">—</span> : null}
        </div>
      </td>
      <td className="num">
        {g.leaving_at ? (
          <Pill tone={days != null && days <= 7 ? "bad" : "warn"} title={days != null && days >= 0 ? `em ${days + 1} dias` : undefined}>
            {fmtDay(g.leaving_at)}
          </Pill>
        ) : (
          <span className="muted" title="Sem data de saída anunciada">
            TBD
          </span>
        )}
      </td>
    </tr>
  );
}

function SyncResult({ st }: { st: GamePassSync }) {
  if (st.running) return <p className="notice ttb-msg">Lendo o catálogo do Game Pass…</p>;
  if (st.error) return <p className="error ttb-msg">Game Pass: {st.error}</p>;
  const lib = st.library;
  return (
    <p className="notice ttb-msg">
      {st.games} jogos no catálogo, {st.leaving} saindo em breve.
      {lib && lib.plan
        ? ` Coleção (${lib.account}, ${lib.plan}): ${lib.added.length} ${lib.added.length === 1 ? "entrou" : "entraram"}, ${lib.removed.length} ${
            lib.removed.length === 1 ? "saiu" : "saíram"
          }.`
        : ` Sem assinatura ativa (ou plano sem catálogo): ${lib?.removed.length ?? 0} ${lib?.removed.length === 1 ? "cópia saiu" : "cópias saíram"} da coleção.`}
    </p>
  );
}

/** POST /api/sync/gamepass dispara; GET a cada 2s enquanto roda; recarrega no fim. */
function useGamePassSync(onDone: () => void) {
  const [status, setStatus] = useState<GamePassSync | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const was = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;

  const poll = useCallback(async () => {
    try {
      const st = await api<GamePassSync>("sync/gamepass");
      setStatus(st);
      if (st.running) {
        setSeen(true);
        was.current = true;
        timer.current = setTimeout(poll, 2000);
      } else if (was.current) {
        was.current = false;
        done.current();
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    poll();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poll]);

  async function start() {
    setError(null);
    setSeen(true);
    try {
      await api("sync/gamepass", { method: "POST" });
    } catch (e) {
      if (!/rodando/.test((e as Error).message)) {
        setError((e as Error).message);
        return;
      }
    }
    was.current = true;
    poll();
  }

  return { status: seen || status?.running ? status : null, running: Boolean(status?.running), error, start };
}
