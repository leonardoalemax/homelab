"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, fmtHours, patch, type Account, type Game, type Meta } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { rememberListQuery } from "@/lib/listQuery";
import { AccountAvatar } from "./AccountAvatar";
import { Img } from "./Img";
import { MultiSelect } from "./MultiSelect";
import { useTTBSync } from "./TTBSync";

const FILTERS = ["q", "platform", "store", "modality", "account", "finished", "installed", "abandoned", "hidden", "sort"] as const;

// Ordenações do select (útil na vista de capas, que não tem cabeçalho).
const SORTS: [string, string][] = [
  ["", "Ordenar: título A–Z"],
  ["-title", "Título Z–A"],
  ["hours", "Mais curtos"],
  ["-hours", "Mais longos"],
  ["platforms", "Console"],
  ["modality", "Modalidade"],
  ["store", "Loja"],
  ["accounts", "Conta"],
  ["-finished", "Terminados primeiro"],
  ["-installed", "Instalados primeiro"],
  ["-abandoned", "Abandonados primeiro"],
  ["-updated", "Editados recentemente"],
  ["-created", "Adicionados recentemente"],
];

export function GamesList() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const metaFetch = useFetch<Meta>("meta");
  const meta = metaFetch.data ?? {};
  // Tudo que define a lista mora na URL: filtros, ordenação e a vista (view=capas).
  const view = params.get("view") === "capas" ? "grid" : "table";
  const urlQ = params.get("q") ?? "";
  const [q, setQ] = useState(urlQ);

  const query = useMemo(() => {
    const p = new URLSearchParams();
    for (const k of FILTERS) for (const v of params.getAll(k)) if (v) p.append(k, v);
    return p.toString();
  }, [params]);

  const { data: games, setData, error, loading, reload } = useFetch<Game[]>(`games${query ? `?${query}` : ""}`);
  const accountsFetch = useFetch<Account[]>("accounts");
  const accounts = accountsFetch.data;

  // Sync de tempos pelo IGDB (botão só aparece com IGDB_CLIENT_ID/SECRET no backend)
  const igdbEnabled = Boolean(meta.integrations?.includes("igdb"));
  const ttb = useTTBSync(reload, igdbEnabled);

  // Importação da Steam (botão só aparece com STEAM_API_KEY e STEAM_IDS no backend)
  const steamEnabled = meta.integrations?.includes("steam");
  const [steamStatus, setSteamStatus] = useState<{ busy?: boolean; msg?: string; error?: boolean }>({});
  async function importSteam() {
    setSteamStatus({ busy: true, msg: "Buscando sua biblioteca na Steam…" });
    try {
      const res = await api<{ accounts: { account: string; games: number; created: number; updated: number }[]; ttb_sync_started: boolean }>("import/steam", {
        method: "POST",
      });
      const msg = res.accounts.map((a) => `${a.account}: ${a.games} jogos (${a.created} novos, ${a.updated} atualizados)`).join(" · ");
      setSteamStatus({ msg: `Steam importada. ${msg}${res.ttb_sync_started ? " Buscando os tempos no IGDB…" : ""}` });
      if (res.ttb_sync_started) ttb.watch();
      reload();
      accountsFetch.reload();
      metaFetch.reload();
    } catch (e) {
      setSteamStatus({ msg: (e as Error).message, error: true });
    }
  }
  const accountByName = useMemo(() => new Map((accounts ?? []).map((a) => [a.name, a])), [accounts]);

  // lembra a URL atual para o formulário e o menu voltarem com os mesmos filtros
  const fullQuery = params.toString();
  useEffect(() => rememberListQuery(pathname, fullQuery), [pathname, fullQuery]);

  // voltar/avançar do navegador muda a URL: o campo de busca acompanha
  useEffect(() => setQ(urlQ), [urlQ]);

  // busca com debounce
  useEffect(() => {
    if (urlQ === q) return;
    const t = setTimeout(() => setParams({ q }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  // Parte da URL atual de verdade (não do render), para um filtro trocado
  // durante o debounce da busca não ser desfeito por ele.
  // Lista vira parâmetro repetido (platform=PS4&platform=PS5); vazio remove.
  function setParams(changes: Record<string, string | string[]>, base = window.location.search) {
    const p = new URLSearchParams(base);
    for (const [k, v] of Object.entries(changes)) {
      p.delete(k);
      for (const item of Array.isArray(v) ? v : [v]) if (item) p.append(k, item);
    }
    router.replace(`${pathname}${p.size ? `?${p}` : ""}`, { scroll: false });
  }

  const setFilter = (key: string, value: string | string[]) => setParams({ [key]: value });

  // Clique no cabeçalho: ordena pela coluna; clicar de novo inverte.
  const sort = params.get("sort") || "title";
  const sortBy = (key: string) => setParams({ sort: sort === key ? `-${key}` : key === "title" ? "" : key });
  const changeView = (v: "grid" | "table") => setParams({ view: v === "grid" ? "capas" : "" });

  // limpar mantém o modo (lista/capas, escondidos)
  function clearFilters() {
    setQ("");
    const keep = new URLSearchParams();
    for (const k of ["view", "hidden"]) if (params.get(k)) keep.set(k, params.get(k)!);
    setParams({}, keep.toString());
  }
  const hasFilters = [...params.keys()].some((k) => k !== "view" && k !== "hidden");

  async function toggle(game: Game, field: "installed" | "finished" | "abandoned") {
    const on = !game[field];
    const changes: Partial<Game> = { [field]: on };
    // terminado e abandonado se excluem
    if (on && field === "finished") changes.abandoned = false;
    if (on && field === "abandoned") changes.finished = false;
    const updated = await patch<Game>("games", game.id, changes);
    setData((list) => list?.map((g) => (g.id === game.id ? updated : g)) ?? null);
  }

  // Esconder/mostrar tira o jogo da lista atual (a visão é só de um dos dois).
  async function setHidden(game: Game, hide: boolean) {
    await patch<Game>("games", game.id, { hidden: hide });
    setData((list) => list?.filter((g) => g.id !== game.id) ?? null);
    hiddenList.reload();
  }

  const showingHidden = params.get("hidden") === "true";
  const hiddenList = useFetch<Game[]>("games?hidden=true");
  const hiddenCount = hiddenList.data?.length ?? 0;

  const totalHours = (games ?? []).filter((g) => !g.finished && !g.abandoned).reduce((s, g) => s + (g.hours_to_beat ?? 0), 0);

  const hideButton = (g: Game) => (
    <button
      type="button"
      className={`icon-btn ${showingHidden ? "show" : ""}`}
      title={showingHidden ? "Mostrar de novo" : "Esconder (sai da lista e do dashboard)"}
      aria-label={showingHidden ? `Mostrar ${g.title}` : `Esconder ${g.title}`}
      onClick={(e) => {
        e.preventDefault();
        setHidden(g, !showingHidden);
      }}
    >
      {showingHidden ? "Mostrar" : "Esconder"}
    </button>
  );

  const multi = (key: string, label: string, options: string[] = []) => (
    <MultiSelect label={label} options={options} value={params.getAll(key)} onChange={(v) => setFilter(key, v)} />
  );

  const th = (key: string, label: string, className = "") => {
    const active = sort === key || sort === `-${key}`;
    return (
      <th className={`${className} sortable ${active ? "sorted" : ""}`} aria-sort={active ? (sort.startsWith("-") ? "descending" : "ascending") : "none"}>
        <button type="button" onClick={() => sortBy(key)}>
          {label}
          <span className="arrow">{active ? (sort.startsWith("-") ? "▼" : "▲") : "↕"}</span>
        </button>
      </th>
    );
  };

  return (
    <>
      <div className="page-head">
        <h1>{showingHidden ? "Jogos escondidos" : "Jogos"}</h1>
        <div className="head-actions">
          {showingHidden ? (
            <button type="button" className="btn" onClick={() => setParams({ hidden: "" })}>
              ← Voltar para a lista
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => setParams({ hidden: "true" })} disabled={!hiddenCount}>
              Escondidos ({hiddenCount})
            </button>
          )}
          {igdbEnabled && !showingHidden ? ttb.button : null}
          {steamEnabled && !showingHidden ? (
            <button type="button" className="btn" onClick={importSteam} disabled={steamStatus.busy}>
              {steamStatus.busy ? "Importando…" : "Importar da Steam"}
            </button>
          ) : null}
          <Link className="btn primary" href="/jogos/novo">
            + Novo jogo
          </Link>
        </div>
      </div>
      {ttb.panel}
      {steamStatus.msg && !steamStatus.busy ? <p className={steamStatus.error ? "error" : "notice"}>{steamStatus.msg}</p> : null}
      {showingHidden ? (
        <p className="muted small">Estes jogos não aparecem na lista nem contam no dashboard. Use “Mostrar” para trazê-los de volta.</p>
      ) : null}

      <div className="filters">
        <input type="search" placeholder="Buscar título…" value={q} onChange={(e) => setQ(e.target.value)} />
        {multi("platform", "Todos os consoles", meta.platforms)}
        {multi("store", "Todas as lojas", meta.stores)}
        {multi("modality", "Todas as modalidades", meta.modalities)}
        {multi("account", "Todas as contas", meta.accounts)}
        <select value={params.get("finished") ?? ""} onChange={(e) => setFilter("finished", e.target.value)}>
          <option value="">Terminado?</option>
          <option value="true">Terminados</option>
          <option value="false">Não terminados</option>
        </select>
        <select value={params.get("abandoned") ?? ""} onChange={(e) => setFilter("abandoned", e.target.value)}>
          <option value="">Abandonado?</option>
          <option value="true">Abandonados</option>
          <option value="false">Não abandonados</option>
        </select>
        <select value={params.get("installed") ?? ""} onChange={(e) => setFilter("installed", e.target.value)}>
          <option value="">Instalado?</option>
          <option value="true">Instalados</option>
          <option value="false">Não instalados</option>
        </select>
        <select value={params.get("sort") ?? ""} onChange={(e) => setFilter("sort", e.target.value)}>
          {SORTS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
          {/* ordenação vinda de um clique no cabeçalho sem item equivalente no select */}
          {params.get("sort") && !SORTS.some(([v]) => v === params.get("sort")) ? <option value={params.get("sort")!}>Ordem da coluna</option> : null}
        </select>
        <div className="segmented">
          <button className={view === "table" ? "on" : ""} onClick={() => changeView("table")}>
            Lista
          </button>
          <button className={view === "grid" ? "on" : ""} onClick={() => changeView("grid")}>
            Capas
          </button>
        </div>
      </div>

      {error ? <p className="error">{error}</p> : null}
      <p className="muted small">
        {loading && !games ? "Carregando…" : `${games?.length ?? 0} jogos · ${fmtHours(totalHours)} pra terminar os que faltam`}
        {hasFilters ? (
          <>
            {" · "}
            <button type="button" className="linklike" onClick={clearFilters}>
              limpar filtros
            </button>
          </>
        ) : null}
      </p>

      {view === "grid" ? (
        <div className="grid">
          {(games ?? []).map((g) => (
            <div key={g.id} className="tile-wrap">
              <Link href={`/jogos/${g.id}`} className={`tile ${g.finished ? "done" : ""} ${g.abandoned ? "abandoned" : ""}`}>
                {g.cover_url ? <img src={g.cover_url} alt="" loading="lazy" /> : <div className="noimg">{g.title}</div>}
                <div className="tile-title">{g.title}</div>
                <div className="tile-sub">
                  {g.abandoned ? "Abandonado · " : ""}
                  {g.platforms.join(", ")} · {fmtHours(g.hours_to_beat)}
                </div>
              </Link>
              {hideButton(g)}
            </div>
          ))}
        </div>
      ) : (
        <table className="table games">
          <thead>
            <tr>
              <th></th>
              {th("title", "Título")}
              {th("modality", "Modalidade")}
              {th("platforms", "Console")}
              {th("hours", "Tempo", "num")}
              {th("installed", "Instalado")}
              {th("finished", "Terminado")}
              {th("abandoned", "Abandonado")}
              {th("accounts", "Conta")}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(games ?? []).map((g) => (
              <tr key={g.id} className={`${g.finished ? "done" : ""} ${g.abandoned ? "abandoned" : ""}`}>
                <td><Img className="thumb" src={g.cover_url} /></td>
                <td>
                  <Link href={`/jogos/${g.id}`}>{g.title}</Link>
                  <div className="muted small">{g.store}</div>
                </td>
                <td>
                  <span className={`badge m-${slug(g.modality)}`}>{g.modality}</span>
                </td>
                <td>
                  {g.platforms.map((p) => (
                    <span key={p} className={`badge p-${slug(p)}`}>
                      {p}
                    </span>
                  ))}
                </td>
                <td className="num">{fmtHours(g.hours_to_beat)}</td>
                <td>
                  <input type="checkbox" checked={g.installed} onChange={() => toggle(g, "installed")} aria-label="Instalado" />
                </td>
                <td>
                  <input type="checkbox" checked={g.finished} onChange={() => toggle(g, "finished")} aria-label="Terminado" />
                </td>
                <td>
                  <input type="checkbox" className="abandon" checked={g.abandoned} onChange={() => toggle(g, "abandoned")} aria-label="Abandonado" />
                </td>
                <td>
                  <div className="avatars">
                    {g.accounts.map((name) => (
                      <AccountAvatar key={name} name={name} account={accountByName.get(name)} href={`/jogos?account=${encodeURIComponent(name)}`} />
                    ))}
                  </div>
                </td>
                <td>{hideButton(g)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
