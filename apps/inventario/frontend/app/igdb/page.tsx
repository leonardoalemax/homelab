"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { api, type IgdbSourceRow, type IgdbSources } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { IgdbPickModal } from "@/components/IgdbLinkModal";
import { Button, FilterTabs, KeyCard, PageHeader, Pill, SearchField } from "@/ui";

type Source = "" | IgdbSourceRow["source"];
type Linked = "" | "false" | "true";

const SOURCES: { value: Exclude<Source, "">; label: string }[] = [
  { value: "games", label: "Coleção" },
  { value: "psn", label: "Troféus PSN" },
  { value: "steam", label: "Conquistas Steam" },
  { value: "xbox", label: "Conquistas Xbox" },
];

const PAGE = 100;

export default function IgdbLinksPage() {
  return (
    <Suspense>
      <IgdbLinksView />
    </Suspense>
  );
}

function IgdbLinksView() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const source = (params.get("fonte") ?? "") as Source;
  const linked = (params.get("ligacao") ?? "false") as Linked;
  const [q, setQ] = useState(params.get("q") ?? "");
  const [term, setTerm] = useState(q);
  const [shown, setShown] = useState(PAGE);
  const [picking, setPicking] = useState<IgdbSourceRow | null>(null);

  // busca só depois de uma pausa na digitação
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const qs = new URLSearchParams();
  if (source) qs.set("source", source);
  if (linked) qs.set("linked", linked);
  if (term) qs.set("q", term);
  const data = useFetch<IgdbSources>(`igdb-links?${qs}`);

  useEffect(() => setShown(PAGE), [source, linked, term]);

  function setParam(key: string, value: string, def = "") {
    const p = new URLSearchParams(params.toString());
    if (value === def) p.delete(key);
    else p.set(key, value);
    router.replace(p.size ? `${path}?${p}` : path, { scroll: false });
  }

  const counts = data.data?.counts;
  const sum = (f: (c: { total: number; linked: number }) => number, only?: Source) =>
    counts ? SOURCES.filter((s) => !only || s.value === only).reduce((n, s) => n + f(counts[s.value]), 0) : undefined;
  // contagem das abas de fonte segue o filtro de ligação
  const tabCount = (only?: Source) =>
    sum((c) => (linked === "false" ? c.total - c.linked : linked === "true" ? c.linked : c.total), only);
  const rows = data.data?.rows ?? [];
  const unlinkedHere = sum((c) => c.total - c.linked, source || undefined);

  async function pick(row: IgdbSourceRow, igdbId: number | null) {
    await api("igdb-links", { method: "PUT", body: JSON.stringify({ source: row.source, account: row.account, key: row.key, igdb_id: igdbId }) });
    await data.reload();
  }

  return (
    <>
      <PageHeader
        title="Ligação com IGDB"
        subtitle="Todas as fontes de jogo (cópias da coleção e jogos de troféus e conquistas de cada conta) e o jogo do IGDB ligado a cada uma. A ligação junta tudo na página do jogo."
      />

      <div className="filters trophy-filters">
        <FilterTabs
          label="Fonte"
          value={source}
          onChange={(v) => setParam("fonte", v)}
          tabs={[{ value: "" as Source, label: "Todas", count: tabCount() }, ...SOURCES.map((s) => ({ value: s.value as Source, label: s.label, count: tabCount(s.value) }))]}
        />
        <FilterTabs
          label="Ligação"
          value={linked}
          onChange={(v) => setParam("ligacao", v, "false")}
          tabs={[
            { value: "false" as Linked, label: "Sem ligação" },
            { value: "true" as Linked, label: "Ligados" },
            { value: "" as Linked, label: "Todos" },
          ]}
        />
        <SearchField label="Buscar jogo" placeholder="Buscar pelo nome na fonte ou no IGDB…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {data.error ? <p className="error">{data.error}</p> : null}
      <p className="list-meta">
        {rows.length} {rows.length === 1 ? "item" : "itens"}
        {unlinkedHere != null ? ` · ${unlinkedHere} sem ligação ${source ? "nesta fonte" : "no total"}` : ""}
      </p>

      {rows.length ? (
        <div className="table-card">
          <table className="table games igdb-links">
            <thead>
              <tr>
                <th>Fonte</th>
                <th>Id na fonte</th>
                <th>Jogo na fonte</th>
                <th>No IGDB</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, shown).map((r) => (
                <Row key={`${r.source}:${r.account}:${r.key}`} r={r} onPick={() => setPicking(r)} />
              ))}
            </tbody>
          </table>
        </div>
      ) : !data.loading ? (
        <p className="muted">{linked === "false" ? "Nada sem ligação aqui." : "Nada encontrado."}</p>
      ) : null}
      {rows.length > shown ? (
        <p>
          <Button variant="secondary" onClick={() => setShown(shown + PAGE)}>
            Mostrar mais ({rows.length - shown})
          </Button>
        </p>
      ) : null}

      {picking ? (
        <IgdbPickModal
          name={picking.name}
          platform={picking.platforms[0]}
          currentId={picking.igdb_id}
          subtitle={
            <>
              <strong>{picking.name}</strong> · {picking.source_label}
              {picking.account ? ` · ${picking.account}` : ""}
              {picking.igdb_id ? ` · ligado a ${picking.igdb_name ?? `#${picking.igdb_id}`}` : " · sem ligação"}
            </>
          }
          note={picking.source === "games" ? "Ao escolher, o tempo pra terminar passa a ser o do IGDB (quando ele tiver)." : "A escolha fica marcada como manual: a ligação automática não mexe mais nela."}
          onClose={() => setPicking(null)}
          onPick={(id) => pick(picking, id)}
        />
      ) : null}
    </>
  );
}

function Row({ r, onPick }: { r: IgdbSourceRow; onPick: () => void }) {
  const year = r.igdb_release_date ? new Date(r.igdb_release_date).getUTCFullYear() : null;
  return (
    <tr>
      <td>
        <div>{r.source_label}</div>
        {r.account ? <div className="muted small">{r.account}</div> : null}
      </td>
      <td>
        <SourceIds r={r} />
      </td>
      <td>
        <div className="game-cell">
          <KeyCard compact title={r.name} cover={r.image_url} platform={r.platforms[0]} />
          <div>
            {r.source === "games" ? (
              <Link className="game-title" href={`/jogos/${r.key}`}>
                {r.name}
              </Link>
            ) : (
              <span className="game-title">{r.name}</span>
            )}
            <div className="game-sub">{r.platforms.join(", ")}</div>
          </div>
        </div>
      </td>
      <td>
        {r.igdb_id ? (
          <div className="game-cell">
            <KeyCard compact title={r.igdb_name ?? `#${r.igdb_id}`} cover={r.igdb_cover_url} platform={r.platforms[0]} />
            <div>
              {r.title_id ? (
                <Link className="game-title" href={`/jogo/${r.title_id}`}>
                  {r.igdb_name ?? "Ainda não buscado no IGDB"}
                </Link>
              ) : (
                <span className="game-title">{r.igdb_name}</span>
              )}
              <div className="game-sub">
                {year ? <span>{year}</span> : null}
                {r.igdb_url ? (
                  <a href={r.igdb_url} target="_blank" rel="noreferrer">
                    IGDB #{r.igdb_id}
                  </a>
                ) : (
                  <span>IGDB #{r.igdb_id}</span>
                )}
                {r.manual ? (
                  <Pill tone="neutral" title="Escolhida à mão: a ligação automática não mexe">
                    Manual
                  </Pill>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <span className="muted">Sem ligação</span>
        )}
      </td>
      <td>
        <div className="row-actions">
          <Button className="keep" variant={r.igdb_id ? "ghost" : "primary"} size="sm" icon="link" onClick={onPick}>
            {r.igdb_id ? "Trocar" : "Ligar"}
          </Button>
        </div>
      </td>
    </tr>
  );
}

// rótulo de cada id da loja
const ID_LABEL: Record<string, string> = { psn: "PS Store", psnp: "Produto PS", ms: "Microsoft Store", steam: "Steam" };

/** Ids do jogo na fonte: os da loja (CUSA, produto, app id) e o da linha (NPWR, title id, cópia). */
function SourceIds({ r }: { r: IgdbSourceRow }) {
  const own = r.source === "games" ? `cópia ${r.key}` : r.source === "steam" ? null : r.key;
  return (
    <div className="source-ids">
      {r.source_ids.map((id) => {
        const [kind, value] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
        return (
          <div key={id} title={ID_LABEL[kind] ?? kind}>
            <code className="small">{value}</code>
          </div>
        );
      })}
      {own ? (
        <div className="muted small" title={r.source === "games" ? "Id da cópia no inventário" : "Id da lista de troféus/conquistas"}>
          {own}
        </div>
      ) : null}
      {!r.source_ids.length && r.source === "games" ? <div className="muted small">sem id da loja</div> : null}
    </div>
  );
}
