"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { api, fmtHours, patch, type Account, type Game, type Meta } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { listHref, rememberGamesList, rememberListQuery } from "@/lib/listQuery";
import { AccountAvatar } from "./AccountAvatar";
import { Img } from "./Img";
import { MultiSelect } from "./MultiSelect";
import { IgdbLinkModal } from "./IgdbLinkModal";
import { useTTBSync } from "./TTBSync";

const FILTERS = ["q", "platform", "store", "modality", "account", "finished", "installed", "abandoned", "backlog", "igdb", "sort"] as const;
// Progresso (instalado/terminado/abandonado), horas e IGDB são assunto do
// backlog: a coleção não mostra nem filtra por eles.
const PROGRESS = new Set(["igdb", "release", "-release", "finished", "installed", "abandoned", "-finished", "-installed", "-abandoned", "hours", "-hours"]);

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
  ["-backlog", "No backlog primeiro"],
  ["-release", "Lançados recentemente"],
  ["release", "Lançados há mais tempo"],
  ["-updated", "Editados recentemente"],
  ["-created", "Adicionados recentemente"],
];

/**
 * Lista de jogos em duas visões sobre a mesma base: a coleção (tudo o que você
 * tem, de qualquer tipo e licença) e o backlog (o que você pretende jogar).
 */
export function GamesList({ mode }: { mode: "colecao" | "backlog" }) {
  const isBacklog = mode === "backlog";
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
    for (const k of FILTERS) {
      if (!isBacklog && PROGRESS.has(k)) continue;
      for (const v of params.getAll(k)) if (v && (isBacklog || k !== "sort" || !PROGRESS.has(v))) p.append(k, v);
    }
    if (isBacklog) p.set("backlog", "true");
    return p.toString();
  }, [params, isBacklog]);

  const { data: games, setData, error, loading, reload } = useFetch<Game[]>(`games${query ? `?${query}` : ""}`);
  const accountsFetch = useFetch<Account[]>("accounts");
  const accounts = accountsFetch.data;

  // Sync de tempos pelo IGDB (botão só aparece com IGDB_CLIENT_ID/SECRET no backend)
  const igdbEnabled = Boolean(meta.integrations?.includes("igdb"));
  const ttb = useTTBSync(reload, igdbEnabled);

  // Importação da Steam (com STEAM_API_KEY e STEAM_IDS no backend)
  const steamEnabled = Boolean(meta.integrations?.includes("steam"));
  const [steamStatus, setSteamStatus] = useState<{ busy?: boolean; msg?: string; error?: boolean }>({});

  // "Sincronizar tudo": importa a Steam e depois roda o IGDB (liga os jogos
  // pelo título, preenche tempos e datas de lançamento). Cada etapa só roda se
  // estiver configurada no backend; um erro na Steam não impede o IGDB.
  async function syncAll() {
    let ttbStarted = false;
    if (steamEnabled) {
      setSteamStatus({ busy: true, msg: "Buscando sua biblioteca na Steam…" });
      try {
        const res = await api<{ accounts: { account: string; games: number; created: number; updated: number }[]; ttb_sync_started: boolean }>("import/steam", {
          method: "POST",
        });
        const msg = res.accounts.map((a) => `${a.account}: ${a.games} jogos (${a.created} novos, ${a.updated} atualizados)`).join(" · ");
        setSteamStatus({ msg: `Steam: ${msg}.` });
        ttbStarted = res.ttb_sync_started;
        reload();
        accountsFetch.reload();
        metaFetch.reload();
      } catch (e) {
        setSteamStatus({ msg: `Steam: ${(e as Error).message}`, error: true });
      }
    }
    if (igdbEnabled) {
      if (ttbStarted) ttb.watch();
      else await ttb.start();
    }
  }
  const syncBusy = Boolean(steamStatus.busy) || ttb.running;
  const syncButton =
    steamEnabled || igdbEnabled ? (
      <button
        type="button"
        className="btn"
        onClick={syncAll}
        disabled={syncBusy}
        title={[steamEnabled && "importa a biblioteca da Steam", igdbEnabled && "liga os jogos ao IGDB e busca tempos e datas de lançamento"].filter(Boolean).join(", depois ")}
      >
        {steamStatus.busy ? "Steam…" : ttb.running ? `IGDB ${ttb.status!.done}/${ttb.status!.total}…` : "⟳ Sincronizar tudo"}
      </button>
    ) : null;
  const accountByName = useMemo(() => new Map((accounts ?? []).map((a) => [a.name, a])), [accounts]);

  // lembra a URL atual para o formulário e o menu voltarem com os mesmos filtros
  const fullQuery = params.toString();
  useEffect(() => rememberListQuery(pathname, fullQuery), [pathname, fullQuery]);
  useEffect(() => rememberGamesList(pathname), [pathname]);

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

  // limpar mantém o modo (lista/capas)
  function clearFilters() {
    setQ("");
    const keep = new URLSearchParams();
    if (params.get("view")) keep.set("view", params.get("view")!);
    setParams({}, keep.toString());
  }
  const hasFilters = [...params.keys()].some((k) => k !== "view");

  type Flag = "installed" | "finished" | "abandoned";
  const toggle = (game: Game, field: Flag) => setFlag(game, field, !game[field]);

  async function setFlag(game: Game, field: Flag, on: boolean) {
    const changes: Partial<Game> = { [field]: on };
    // terminado e abandonado se excluem
    if (on && field === "finished") changes.abandoned = false;
    if (on && field === "abandoned") changes.finished = false;
    const updated = await patch<Game>("games", game.id, changes);
    setData((list) => list?.map((g) => (g.id === game.id ? updated : g)) ?? null);
  }

  // Adicionar/tirar do backlog. No backlog (ou na coleção filtrada por
  // "no backlog?") o jogo sai da lista; na coleção sem esse filtro, só troca o botão.
  // ligação com o IGDB (só no backlog): o modal busca e grava a escolha
  const [linking, setLinking] = useState<{ game: Game; others: Game[] } | null>(null);
  function onLinked(updated: Game) {
    const leaves = params.get("igdb") === "false" && updated.igdb_id != null;
    setData((list) => (leaves ? list?.filter((g) => g.id !== updated.id) : list?.map((g) => (g.id === updated.id ? updated : g))) ?? null);
  }
  // demos raramente estão no IGDB: não contam como pendência (dá pra ligar mesmo assim)
  const needsLink = (g: Game) => g.igdb_id == null && g.modality !== "Demo";
  const unlinked = (games ?? []).filter(needsLink).length;

  // No backlog o que aparece é o jogo do IGDB (título, capa, ano); os dados da
  // loja só aparecem enquanto não houver ligação.
  const shownTitle = (g: Game) => (isBacklog && g.igdb_name ? g.igdb_name : g.title);
  const shownCover = (g: Game) => (isBacklog && g.igdb_cover_url ? g.igdb_cover_url : g.cover_url);
  const storeTitle = (g: Game) => (shownTitle(g) !== g.title ? `Na loja: ${g.title}` : undefined);

  // a busca do modal funciona também sem o IGDB no ar (procura no cache)
  const igdbCell = (g: Game, others: Game[] = []) =>
    g.igdb_id != null ? (
      <div className="igdb-cell">
        {g.igdb_url ? (
          <a href={g.igdb_url} target="_blank" rel="noreferrer" title={`Abrir no IGDB (#${g.igdb_id})`}>
            IGDB ↗
          </a>
        ) : (
          <span className="muted" title="Ainda não está no cache: o próximo sync baixa os dados">
            #{g.igdb_id}
          </span>
        )}
        <button
          type="button"
          className="icon-btn"
          title={others.length ? "Trocar o jogo ligado no IGDB (de todos os itens)" : "Trocar o jogo ligado no IGDB"}
          onClick={() => setLinking({ game: g, others })}
        >
          trocar
        </button>
      </div>
    ) : needsLink(g) ? (
      <button type="button" className="igdb-warn" title="Sem ligação com o IGDB: clique para buscar o jogo" onClick={() => setLinking({ game: g, others: [] })}>
        ⚠ Ligar
      </button>
    ) : (
      <button type="button" className="icon-btn" title="Demo sem ligação com o IGDB: clique para buscar" onClick={() => setLinking({ game: g, others: [] })}>
        ligar
      </button>
    );

  async function setBacklog(game: Game, on: boolean) {
    const updated = await patch<Game>("games", game.id, { backlog: on });
    const leaves = isBacklog || params.get("backlog") != null;
    setData((list) => (leaves ? list?.filter((g) => g.id !== game.id) : list?.map((g) => (g.id === game.id ? updated : g))) ?? null);
  }

  // riscado/esmaecido de terminado e abandonado só no backlog
  const progressClass = (g: { finished: boolean; abandoned: boolean }) => (isBacklog ? `${g.finished ? "done" : ""} ${g.abandoned ? "abandoned" : ""}` : "");

  // No backlog, itens da coleção ligados ao mesmo jogo do IGDB (ex.: a versão
  // de PS4 e a de Switch) viram uma linha só; os itens ficam nos detalhes.
  const groups = useMemo(() => {
    const out: Group[] = [];
    const byKey = new Map<string, Group>();
    for (const g of games ?? []) {
      const key = isBacklog && g.igdb_id != null ? `igdb:${g.igdb_id}` : `id:${g.id}`;
      let grp = byKey.get(key);
      if (!grp) {
        grp = { key, main: g, items: [] };
        byKey.set(key, grp);
        out.push(grp);
      }
      grp.items.push(g);
    }
    return out;
  }, [games, isBacklog]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpanded = (key: string) =>
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // status do grupo: terminado/instalado se algum item estiver; abandonado se
  // algum estiver e nenhum foi terminado
  async function setGroupFlag(grp: Group, field: Flag, on: boolean) {
    for (const g of grp.items) if (g[field] !== on) await setFlag(g, field, on);
  }
  async function removeGroup(grp: Group) {
    for (const g of grp.items) await setBacklog(g, false);
  }

  const totalHours = groups
    .map(summary)
    .filter((a) => !a.finished && !a.abandoned)
    .reduce((s, a) => s + (a.hours ?? 0), 0);
  const itemCount = games?.length ?? 0;

  // Na coleção, quem já está no backlog mostra a marca o tempo todo; o resto
  // ganha "+ Backlog" ao passar o mouse. No backlog, o botão é só para tirar.
  const backlogButton = (g: Game) => {
    const label = isBacklog ? "Tirar" : g.backlog ? "No backlog ✓" : "+ Backlog";
    const title = isBacklog || g.backlog ? "Tirar do backlog (continua na coleção)" : "Adicionar ao backlog";
    return (
      <button
        type="button"
        className={`icon-btn ${!isBacklog && g.backlog ? "show" : ""}`}
        title={title}
        aria-label={`${title}: ${g.title}`}
        onClick={(e) => {
          e.preventDefault();
          setBacklog(g, !g.backlog);
        }}
      >
        {label}
      </button>
    );
  };

  const avatars = (names: string[]) => (
    <div className="avatars">
      {names.map((name) => (
        <AccountAvatar key={name} name={name} account={accountByName.get(name)} href={`${pathname}?account=${encodeURIComponent(name)}`} />
      ))}
    </div>
  );
  const platformBadges = (list: string[]) =>
    list.map((p) => (
      <span key={p} className={`badge p-${slug(p)}`}>
        {p}
      </span>
    ));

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
        <h1>{isBacklog ? "Backlog" : "Coleção"}</h1>
        <div className="head-actions">
          {syncButton}
          <Link className="btn primary" href={isBacklog ? "/jogos/novo?backlog=true" : "/jogos/novo"}>
            + Novo jogo
          </Link>
        </div>
      </div>
      {ttb.panel}
      {steamStatus.msg ? <p className={`ttb-msg ${steamStatus.error ? "error" : "notice"}`}>{steamStatus.msg}</p> : null}
      <p className="muted small">
        {isBacklog ? (
          <>
            Os jogos que você pretende jogar; são eles que contam no dashboard. Adicione mais pela <Link href={listHref("/jogos")}>coleção</Link>.
          </>
        ) : (
          "Tudo o que você tem, de qualquer tipo e licença. Use “+ Backlog” nos jogos que pretende jogar."
        )}
      </p>

      <div className="filters">
        <input type="search" placeholder="Buscar título…" value={q} onChange={(e) => setQ(e.target.value)} />
        {multi("platform", "Todos os consoles", meta.platforms)}
        {multi("store", "Todas as lojas", meta.stores)}
        {multi("modality", "Todas as modalidades", meta.modalities)}
        {multi("account", "Todas as contas", meta.accounts)}
        {isBacklog ? (
          <>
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
            <select value={params.get("igdb") ?? ""} onChange={(e) => setFilter("igdb", e.target.value)}>
              <option value="">IGDB?</option>
              <option value="true">Ligados ao IGDB</option>
              <option value="false">Sem ligação</option>
            </select>
          </>
        ) : (
          <select value={params.get("backlog") ?? ""} onChange={(e) => setFilter("backlog", e.target.value)}>
            <option value="">No backlog?</option>
            <option value="true">No backlog</option>
            <option value="false">Fora do backlog</option>
          </select>
        )}
        <select value={params.get("sort") ?? ""} onChange={(e) => setFilter("sort", e.target.value)}>
          {SORTS.filter(([v]) => (isBacklog ? v !== "-backlog" : !PROGRESS.has(v))).map(([v, l]) => (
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
        {loading && !games ? "Carregando…" : `${groups.length} jogos${groups.length !== itemCount ? ` (${itemCount} itens da coleção)` : ""}${isBacklog ? ` · ${fmtHours(totalHours)} pra terminar os que faltam` : ""}`}
        {isBacklog && unlinked && params.get("igdb") !== "false" ? (
          <>
            {" · "}
            <button type="button" className="linklike warn" onClick={() => setFilter("igdb", "false")}>
              ⚠ {unlinked} sem ligação com o IGDB
            </button>
          </>
        ) : null}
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
          {groups.map((grp) => {
            const g = grp.main;
            const a = summary(grp);
            return (
              <div key={grp.key} className="tile-wrap">
                <Link href={`/jogos/${g.id}`} className={`tile ${progressClass(a)}`}>
                  {shownCover(g) ? <img src={shownCover(g)!} alt="" loading="lazy" /> : <div className="noimg">{shownTitle(g)}</div>}
                  <div className="tile-title" title={storeTitle(g)}>
                    {shownTitle(g)}
                  </div>
                  <div className="tile-sub">
                    {isBacklog && a.abandoned ? "Abandonado · " : ""}
                    {a.platforms.join(", ")}
                    {isBacklog && g.release_date ? ` · ${new Date(g.release_date).getUTCFullYear()}` : ""}
                    {isBacklog ? ` · ${fmtHours(a.hours)}` : ""}
                    {grp.items.length > 1 ? ` · ${grp.items.length} itens` : ""}
                  </div>
                </Link>
                {grp.items.length > 1 ? (
                  <button type="button" className="icon-btn" title="Tirar todos os itens do backlog" onClick={() => removeGroup(grp)}>
                    Tirar
                  </button>
                ) : (
                  backlogButton(g)
                )}
                {isBacklog && needsLink(g) ? (
                  <button type="button" className="igdb-warn tile-igdb" title="Sem ligação com o IGDB: clique para buscar o jogo" onClick={() => setLinking({ game: g, others: [] })}>
                    ⚠ IGDB
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <table className="table games">
          <thead>
            <tr>
              <th></th>
              {th("title", "Título")}
              {th("modality", "Modalidade")}
              {th("platforms", "Console")}
              {isBacklog ? th("hours", "Tempo", "num") : null}
              {isBacklog ? th("release", "Ano", "num") : null}
              {isBacklog ? <th>IGDB</th> : null}
              {isBacklog ? (
                <>
                  {th("installed", "Instalado")}
                  {th("finished", "Terminado")}
                  {th("abandoned", "Abandonado")}
                </>
              ) : null}
              {th("accounts", "Conta")}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {groups.map((grp) => {
              const g = grp.main;
              const many = grp.items.length > 1;
              const open = expanded.has(grp.key);
              const a = summary(grp);
              // um item só: a linha é o próprio item; vários: resumo do grupo
              const flag = (field: Flag, label: string, className = "") =>
                many ? (
                  <input
                    type="checkbox"
                    className={className}
                    checked={a[field]}
                    onChange={() => setGroupFlag(grp, field, !a[field])}
                    aria-label={`${label} (todos os itens)`}
                    title={`${grp.items.filter((x) => x[field]).length} de ${grp.items.length} itens · clique para marcar/desmarcar todos`}
                  />
                ) : (
                  <input type="checkbox" className={className} checked={g[field]} onChange={() => toggle(g, field)} aria-label={label} />
                );
              return (
                <Fragment key={grp.key}>
                  <tr className={`${progressClass(a)} ${open ? "group-open" : ""}`}>
                    <td><Img className="thumb" src={shownCover(g)} /></td>
                    <td>
                      <Link href={`/jogos/${g.id}`} title={storeTitle(g)}>
                        {shownTitle(g)}
                      </Link>
                      {many ? (
                        <div className="small">
                          <button type="button" className="linklike" onClick={() => toggleExpanded(grp.key)} aria-expanded={open}>
                            {open ? "▾" : "▸"} {grp.items.length} itens na coleção
                          </button>
                          <span className="muted"> · {a.stores.join(", ")}</span>
                        </div>
                      ) : (
                        <div className="muted small">{g.store}</div>
                      )}
                    </td>
                    <td>
                      {a.modalities.map((m) => (
                        <span key={m} className={`badge m-${slug(m)}`}>
                          {m}
                        </span>
                      ))}
                    </td>
                    <td>{platformBadges(a.platforms)}</td>
                    {isBacklog ? <td className="num">{fmtHours(a.hours)}</td> : null}
                    {isBacklog ? <td className="num">{g.release_date ? new Date(g.release_date).getUTCFullYear() : "—"}</td> : null}
                    {isBacklog ? <td>{igdbCell(g, grp.items.slice(1))}</td> : null}
                    {isBacklog ? (
                      <>
                        <td>{flag("installed", "Instalado")}</td>
                        <td>{flag("finished", "Terminado")}</td>
                        <td>{flag("abandoned", "Abandonado", "abandon")}</td>
                      </>
                    ) : null}
                    <td>{avatars(a.accounts)}</td>
                    <td>
                      {many ? (
                        <button type="button" className="icon-btn" title="Tirar todos os itens do backlog (continuam na coleção)" onClick={() => removeGroup(grp)}>
                          Tirar
                        </button>
                      ) : (
                        backlogButton(g)
                      )}
                    </td>
                  </tr>
                  {many && open
                    ? grp.items.map((it) => (
                        <tr key={it.id} className={`group-item ${progressClass(it)}`}>
                          <td><Img className="thumb" src={it.cover_url} /></td>
                          <td>
                            <Link href={`/jogos/${it.id}`}>{it.title}</Link>
                            <div className="muted small">{it.store}</div>
                          </td>
                          <td>
                            <span className={`badge m-${slug(it.modality)}`}>{it.modality}</span>
                          </td>
                          <td>{platformBadges(it.platforms)}</td>
                          <td className="num">{fmtHours(it.hours_to_beat)}</td>
                          <td></td>
                          <td></td>
                          <td>
                            <input type="checkbox" checked={it.installed} onChange={() => toggle(it, "installed")} aria-label={`Instalado: ${it.title} (${it.store})`} />
                          </td>
                          <td>
                            <input type="checkbox" checked={it.finished} onChange={() => toggle(it, "finished")} aria-label={`Terminado: ${it.title} (${it.store})`} />
                          </td>
                          <td>
                            <input type="checkbox" className="abandon" checked={it.abandoned} onChange={() => toggle(it, "abandoned")} aria-label={`Abandonado: ${it.title} (${it.store})`} />
                          </td>
                          <td>{avatars(it.accounts)}</td>
                          <td>{backlogButton(it)}</td>
                        </tr>
                      ))
                    : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      {linking ? <IgdbLinkModal game={linking.game} others={linking.others} onClose={() => setLinking(null)} onLinked={onLinked} /> : null}
    </>
  );
}

const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");

type Group = { key: string; main: Game; items: Game[] };

const union = (lists: string[][]) => [...new Set(lists.flat())];

/** Resumo de um grupo do backlog (com um item só, é o próprio item). */
function summary(grp: Group) {
  const items = grp.items;
  const finished = items.some((g) => g.finished);
  const hours = items.map((g) => g.hours_to_beat).filter((h): h is number => h != null);
  return {
    installed: items.some((g) => g.installed),
    finished,
    abandoned: !finished && items.some((g) => g.abandoned),
    hours: hours.length ? Math.max(...hours) : null,
    platforms: union(items.map((g) => g.platforms)),
    modalities: union(items.map((g) => [g.modality])),
    accounts: union(items.map((g) => g.accounts)),
    stores: union(items.map((g) => [g.store])),
  };
}
