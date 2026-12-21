"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { api, fmtDay, fmtHours, patch, type Account, type Game, type Meta } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { listHref, rememberGamesList, rememberListQuery } from "@/lib/listQuery";
import { AccountAvatar } from "./AccountAvatar";
import { MultiSelect } from "./MultiSelect";
import { IgdbLinkModal } from "./IgdbLinkModal";
import { useTTBSync } from "./TTBSync";
import { Button, ButtonLink, FilterTabs, KeyCard, KeyCardStack, PageHeader, Pill, PlatformBadge, SearchField, SegmentedControl, StatusToggles } from "@/ui";

const FILTERS = ["q", "platform", "store", "modality", "account", "finished", "installed", "abandoned", "backlog", "igdb", "auto_sync", "sort"] as const;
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
      <Button
        variant="primary"
        icon="sync"
        onClick={syncAll}
        disabled={syncBusy}
        title={[steamEnabled && "importa a biblioteca da Steam", igdbEnabled && "liga os jogos ao IGDB e busca tempos e datas de lançamento"].filter(Boolean).join(", depois ")}
      >
        {steamStatus.busy ? "Steam…" : ttb.running ? `IGDB ${ttb.status!.done}/${ttb.status!.total}…` : "Sincronizar tudo"}
      </Button>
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

  // cópias do mesmo jogo: um cartão por cópia, empilhados (cada um na cor da sua plataforma)
  const stackCards = (grp: Group) => grp.items.map((it) => ({ title: shownTitle(it), cover: shownCover(it), platform: it.platforms[0] }));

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
        <Button
          variant="ghost"
          size="sm"
          title={others.length ? "Trocar o jogo ligado no IGDB (de todos os itens)" : "Trocar o jogo ligado no IGDB"}
          onClick={() => setLinking({ game: g, others })}
        >
          trocar
        </Button>
      </div>
    ) : needsLink(g) ? (
      <Button variant="warn" size="sm" icon="link" title="Sem ligação com o IGDB: clique para buscar o jogo" onClick={() => setLinking({ game: g, others: [] })}>
        Ligar ao IGDB
      </Button>
    ) : (
      <div className="igdb-cell">
        <Button variant="ghost" size="sm" title="Demo sem ligação com o IGDB: clique para buscar" onClick={() => setLinking({ game: g, others: [] })}>
          ligar
        </Button>
      </div>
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

  // Seleção em lote (só na coleção): ids marcados entre os jogos da lista atual.
  // Trocar filtro ou busca limpa a seleção, para nada fora da tela ficar marcado.
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<{ text: string; error?: boolean } | null>(null);
  useEffect(() => setSelected(new Set()), [query]);
  const visibleIds = useMemo(() => (games ?? []).map((g) => g.id), [games]);
  const picked = visibleIds.filter((id) => selected.has(id));
  const allPicked = visibleIds.length > 0 && picked.length === visibleIds.length;
  const togglePick = (id: number) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const pickAll = () => setSelected(allPicked ? new Set() : new Set(visibleIds));

  async function bulk(action: "delete" | "backlog" | "unbacklog") {
    const ids = picked;
    if (!ids.length) return;
    if (action === "delete" && !confirm(`Apagar ${ids.length} ${ids.length === 1 ? "jogo" : "jogos"} da coleção? Não dá pra desfazer.`)) return;
    setBulkBusy(true);
    setBulkMsg(null);
    try {
      const res = await api<{ affected: number }>("games/bulk", { method: "POST", body: JSON.stringify({ ids, action }) });
      const n = res.affected;
      const set = new Set(ids);
      if (action === "delete") {
        setData((list) => list?.filter((g) => !set.has(g.id)) ?? null);
        setBulkMsg({ text: `${n} ${n === 1 ? "jogo apagado" : "jogos apagados"} da coleção.` });
        metaFetch.reload();
      } else {
        const on = action === "backlog";
        // com o filtro "no backlog?" ligado, quem mudou sai da lista
        const leaves = params.get("backlog") != null && params.get("backlog") !== String(on);
        setData((list) => (leaves ? list?.filter((g) => !set.has(g.id)) : list?.map((g) => (set.has(g.id) ? { ...g, backlog: on } : g))) ?? null);
        setBulkMsg({ text: on ? `${n} ${n === 1 ? "jogo entrou" : "jogos entraram"} no backlog.` : `${n} ${n === 1 ? "jogo saiu" : "jogos saíram"} do backlog.` });
      }
      setSelected(new Set());
    } catch (e) {
      setBulkMsg({ text: (e as Error).message, error: true });
    } finally {
      setBulkBusy(false);
    }
  }
  const selectable = !isBacklog;

  const totalHours = groups
    .map(summary)
    .filter((a) => !a.finished && !a.abandoned)
    .reduce((s, a) => s + (a.hours ?? 0), 0);
  const itemCount = games?.length ?? 0;

  // Na coleção, quem já está no backlog mostra a marca o tempo todo; o resto
  // ganha "+ Backlog" ao passar o mouse. No backlog, o botão é só para tirar.
  const backlogButton = (g: Game) => {
    const inBacklog = isBacklog || g.backlog;
    const title = inBacklog ? "Tirar do backlog (continua na coleção)" : "Adicionar ao backlog";
    return (
      <Button
        variant={isBacklog ? "ghost" : g.backlog ? "secondary" : "ghost"}
        size="sm"
        icon={isBacklog ? "x" : g.backlog ? "check" : "plus"}
        className={!isBacklog && g.backlog ? "keep" : ""}
        title={title}
        aria-label={`${title}: ${g.title}`}
        onClick={(e) => {
          e.preventDefault();
          setBacklog(g, !g.backlog);
        }}
      >
        {isBacklog ? "Tirar" : g.backlog ? "No backlog" : "Backlog"}
      </Button>
    );
  };

  const avatars = (names: string[]) => (
    <div className="avatars">
      {names.map((name) => (
        <AccountAvatar key={name} name={name} account={accountByName.get(name)} href={`${pathname}?account=${encodeURIComponent(name)}`} />
      ))}
    </div>
  );
  const platformBadges = (list: string[]) => (
    <div className="badges">
      {list.map((p) => (
        <PlatformBadge key={p} platform={p} />
      ))}
    </div>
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

  // abas de status do backlog: cada uma é uma combinação dos filtros da URL
  const flagKeys = ["finished", "abandoned", "installed", "igdb"] as const;
  const activeTab = STATUS_TABS.find((t) => flagKeys.every((k) => (params.get(k) ?? "") === (t.set[k] ?? "")))?.value ?? "";
  const pickTab = (v: string) => {
    const tab = STATUS_TABS.find((t) => t.value === v)!;
    setParams(Object.fromEntries(flagKeys.map((k) => [k, tab.set[k] ?? ""])));
  };

  const status = (g: { installed: boolean; finished: boolean; abandoned: boolean }, onToggle: (f: Flag) => void, name: string, mixed?: Partial<Record<Flag, string>>) => (
    <StatusToggles value={g} onToggle={onToggle} name={name} mixed={mixed} />
  );

  return (
    <>
      <PageHeader
        title={isBacklog ? "Backlog" : "Coleção"}
        subtitle={
          isBacklog ? (
            <>
              Os jogos que você pretende jogar; são eles que contam no dashboard. Adicione mais pela <Link href={listHref("/jogos")}>coleção</Link>.
            </>
          ) : (
            "Tudo o que você tem, de qualquer tipo e licença. Use “Backlog” nos jogos que pretende jogar."
          )
        }
        actions={
          <>
            {syncButton}
            <ButtonLink variant="secondary" icon="plus" href={isBacklog ? "/jogos/novo?backlog=true" : "/jogos/novo"}>
              Novo jogo
            </ButtonLink>
          </>
        }
      />
      {ttb.panel}
      {steamStatus.msg ? <p className={`ttb-msg ${steamStatus.error ? "error" : "notice"}`}>{steamStatus.msg}</p> : null}

      {isBacklog ? (
        <div className="status-tabs">
          <FilterTabs
            label="Status"
            value={activeTab}
            onChange={pickTab}
            tabs={STATUS_TABS.map((t) => ({
              value: t.value,
              label: t.label,
              tone: t.value === "sem-igdb" ? "warn" : undefined,
              count: t.value === "sem-igdb" && activeTab === "" && unlinked ? unlinked : null,
            }))}
          />
        </div>
      ) : null}

      <div className="filters">
        <SearchField label="Buscar título" placeholder="Buscar título…" value={q} onChange={(e) => setQ(e.target.value)} />
        {multi("platform", "Todos os consoles", meta.platforms)}
        {multi("store", "Todas as lojas", meta.stores)}
        {multi("modality", "Todas as modalidades", meta.modalities)}
        {multi("account", "Todas as contas", meta.accounts)}
        {isBacklog ? null : (
          <select aria-label="No backlog?" value={params.get("backlog") ?? ""} onChange={(e) => setFilter("backlog", e.target.value)}>
            <option value="">No backlog?</option>
            <option value="true">No backlog</option>
            <option value="false">Fora do backlog</option>
          </select>
        )}
        <select aria-label="Origem" value={params.get("auto_sync") ?? ""} onChange={(e) => setFilter("auto_sync", e.target.value)}>
          <option value="">Qualquer origem</option>
          <option value="true">Sync automático</option>
          <option value="false">Cadastro manual</option>
        </select>
        <select aria-label="Ordenar" value={params.get("sort") ?? ""} onChange={(e) => setFilter("sort", e.target.value)}>
          {SORTS.filter(([v]) => (isBacklog ? v !== "-backlog" : !PROGRESS.has(v))).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
          {/* ordenação vinda de um clique no cabeçalho sem item equivalente no select */}
          {params.get("sort") && !SORTS.some(([v]) => v === params.get("sort")) ? <option value={params.get("sort")!}>Ordem da coluna</option> : null}
        </select>
        <SegmentedControl
          label="Visualização"
          value={view}
          onChange={changeView}
          options={[
            { value: "table", label: "Lista", icon: "list" },
            { value: "grid", label: "Capas", icon: "grid" },
          ]}
        />
      </div>

      {error ? <p className="error">{error}</p> : null}
      <p className="list-meta">
        <span>
          {loading && !games
            ? "Carregando…"
            : `${groups.length} jogos${groups.length !== itemCount ? ` (${itemCount} itens da coleção)` : ""}${isBacklog ? ` · ${fmtHours(totalHours)} pra terminar os que faltam` : ""}`}
        </span>
        {isBacklog && unlinked && params.get("igdb") !== "false" ? (
          <button type="button" className="linklike warn" onClick={() => setFilter("igdb", "false")}>
            {unlinked} sem ligação com o IGDB
          </button>
        ) : null}
        {selectable && view === "grid" && visibleIds.length ? (
          <button type="button" className="linklike" onClick={pickAll}>
            {allPicked ? "desmarcar todos" : "selecionar todos"}
          </button>
        ) : null}
        {hasFilters ? (
          <button type="button" className="linklike" onClick={clearFilters}>
            limpar filtros
          </button>
        ) : null}
      </p>

      {selectable && picked.length ? (
        <div className="bulk-bar" role="region" aria-label="Ações em lote">
          <strong>
            {picked.length} {picked.length === 1 ? "selecionado" : "selecionados"}
          </strong>
          <Button size="sm" icon="plus" disabled={bulkBusy} onClick={() => bulk("backlog")}>
            Adicionar ao backlog
          </Button>
          <Button size="sm" icon="x" disabled={bulkBusy} onClick={() => bulk("unbacklog")}>
            Tirar do backlog
          </Button>
          <Button size="sm" variant="danger" icon="trash" disabled={bulkBusy} onClick={() => bulk("delete")}>
            Apagar da coleção
          </Button>
          <button type="button" className="linklike" onClick={() => setSelected(new Set())}>
            limpar seleção
          </button>
        </div>
      ) : null}
      {bulkMsg ? <p className={`ttb-msg ${bulkMsg.error ? "error" : "notice"}`}>{bulkMsg.text}</p> : null}

      {view === "grid" ? (
        <div className="card-grid">
          {groups.map((grp) => {
            const g = grp.main;
            const a = summary(grp);
            return (
              <div key={grp.key} className={`card-tile ${progressClass(a)} ${selectable && selected.has(g.id) ? "picked" : ""}`}>
                {selectable ? (
                  <input type="checkbox" className="tile-pick" checked={selected.has(g.id)} onChange={() => togglePick(g.id)} aria-label={`Selecionar ${g.title}`} />
                ) : null}
                <Link href={gameHref(g)} title={storeTitle(g)}>
                  {grp.items.length > 1 ? (
                    <KeyCardStack cards={stackCards(grp)} />
                  ) : (
                    <KeyCard title={shownTitle(g)} cover={shownCover(g)} platform={a.platforms[0]} dimmed={!isBacklog && !g.backlog} />
                  )}
                  <span className="card-tile-title">{shownTitle(g)}</span>
                </Link>
                <span className="card-tile-sub">
                  {isBacklog && a.abandoned ? "Abandonado · " : isBacklog && a.finished ? "Terminado · " : ""}
                  {a.platforms.join(", ")}
                  {isBacklog && g.release_date ? ` · ${new Date(g.release_date).getUTCFullYear()}` : ""}
                  {isBacklog ? ` · ${fmtHours(a.hours)}` : ""}
                  {grp.items.length > 1 ? ` · ${grp.items.length} cópias` : ""}
                </span>
                {grp.items.length > 1 ? (
                  <Button variant="ghost" size="sm" icon="x" title="Tirar todas as cópias do backlog" onClick={() => removeGroup(grp)}>
                    Tirar
                  </Button>
                ) : (
                  backlogButton(g)
                )}
                {isBacklog && needsLink(g) ? (
                  <span className="tile-igdb">
                    <Button variant="warn" size="sm" icon="link" title="Sem ligação com o IGDB: clique para buscar o jogo" onClick={() => setLinking({ game: g, others: [] })}>
                      IGDB
                    </Button>
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="table-card">
          <table className="table games">
            <thead>
              <tr>
                {selectable ? (
                  <th className="pick">
                    <input
                      type="checkbox"
                      checked={allPicked}
                      ref={(el) => {
                        if (el) el.indeterminate = picked.length > 0 && !allPicked;
                      }}
                      onChange={pickAll}
                      disabled={!visibleIds.length}
                      aria-label={allPicked ? "Desmarcar todos" : `Selecionar todos (${visibleIds.length})`}
                      title={allPicked ? "Desmarcar todos" : "Selecionar todos da lista"}
                    />
                  </th>
                ) : null}
                {th("title", "Jogo")}
                {th("modality", "Modalidade")}
                {th("platforms", "Console")}
                {isBacklog ? th("hours", "Tempo", "num") : null}
                {isBacklog ? th("release", "Ano", "num") : null}
                {isBacklog ? <th>IGDB</th> : null}
                {isBacklog ? <th>Status</th> : null}
                {th("accounts", "Conta")}
                <th>
                  <span className="ui-sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map((grp) => {
                const g = grp.main;
                const many = grp.items.length > 1;
                const open = expanded.has(grp.key);
                const a = summary(grp);
                const unlinkedRow = isBacklog && needsLink(g);
                // vários itens: o status vale para todos; a dica conta quantos estão marcados
                const mixed = many
                  ? (Object.fromEntries(
                      (["installed", "finished", "abandoned"] as Flag[]).map((f) => [f, `${grp.items.filter((x) => x[f]).length} de ${grp.items.length} cópias`]),
                    ) as Record<Flag, string>)
                  : undefined;
                return (
                  <Fragment key={grp.key}>
                    <tr className={`${progressClass(a)} ${open ? "group-open" : ""} ${selectable && selected.has(g.id) ? "picked" : ""}`}>
                      {selectable ? (
                        <td className="pick">
                          <input type="checkbox" checked={selected.has(g.id)} onChange={() => togglePick(g.id)} aria-label={`Selecionar ${g.title}`} />
                        </td>
                      ) : null}
                      <td>
                        <div className="game-cell">
                          {many ? (
                            <KeyCardStack compact cards={stackCards(grp)} />
                          ) : (
                            <KeyCard compact title={shownTitle(g)} cover={shownCover(g)} platform={a.platforms[0]} missing={unlinkedRow && !shownCover(g)} />
                          )}
                          <div>
                            <Link className="game-title" href={gameHref(g)} title={storeTitle(g)}>
                              {shownTitle(g)}
                            </Link>
                            <div className="game-sub">
                              {many ? (
                                <>
                                  <button type="button" className="group-toggle" onClick={() => toggleExpanded(grp.key)} aria-expanded={open}>
                                    {grp.items.length} cópias {open ? "▴" : "▾"}
                                  </button>
                                  <span>{a.stores.join(", ")}</span>
                                </>
                              ) : (
                                <>
                                  <span>{g.store}</span>
                                  {manualPill(g)}
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="badges">
                          {a.modalities.map((m) => (
                            <Pill key={m} tone={modalityTone(m)}>
                              {m}
                            </Pill>
                          ))}
                          {leavingPill(grp.items)}
                        </div>
                      </td>
                      <td>{platformBadges(a.platforms)}</td>
                      {isBacklog ? <td className="num">{fmtHours(a.hours)}</td> : null}
                      {isBacklog ? <td className="num">{g.release_date ? new Date(g.release_date).getUTCFullYear() : "—"}</td> : null}
                      {isBacklog ? <td>{igdbCell(g, grp.items.slice(1))}</td> : null}
                      {isBacklog ? (
                        <td>
                          {many
                            ? status(a, (f) => setGroupFlag(grp, f, !a[f]), shownTitle(g), mixed)
                            : status(g, (f) => toggle(g, f), shownTitle(g))}
                        </td>
                      ) : null}
                      <td>{avatars(a.accounts)}</td>
                      <td>
                        <div className="row-actions">
                          {many ? (
                            <Button variant="ghost" size="sm" icon="x" title="Tirar todas as cópias do backlog (continuam na coleção)" onClick={() => removeGroup(grp)}>
                              Tirar
                            </Button>
                          ) : (
                            backlogButton(g)
                          )}
                        </div>
                      </td>
                    </tr>
                    {many && open
                      ? grp.items.map((it) => (
                          <tr key={it.id} className={`group-item ${progressClass(it)}`}>
                            <td>
                              <div className="game-cell">
                                <KeyCard compact title={it.title} cover={it.cover_url} platform={it.platforms[0]} />
                                <div>
                                  <Link className="game-title" href={`/jogos/${it.id}`}>
                                    {it.title}
                                  </Link>
                                  <div className="game-sub">
                                    <span>{it.store}</span>
                                    {manualPill(it)}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td>
                              <div className="badges">
                                <Pill tone={modalityTone(it.modality)}>{it.modality}</Pill>
                                {leavingPill([it])}
                              </div>
                            </td>
                            <td>{platformBadges(it.platforms)}</td>
                            <td className="num">{fmtHours(it.hours_to_beat)}</td>
                            <td></td>
                            <td></td>
                            <td>{status(it, (f) => toggle(it, f), `${it.title} (${it.store})`)}</td>
                            <td>{avatars(it.accounts)}</td>
                            <td>
                              <div className="row-actions">{backlogButton(it)}</div>
                            </td>
                          </tr>
                        ))
                      : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {linking ? <IgdbLinkModal game={linking.game} others={linking.others} onClose={() => setLinking(null)} onLinked={onLinked} /> : null}
    </>
  );
}

// Abas de status do backlog e os filtros que cada uma liga
const STATUS_TABS: { value: string; label: string; set: Partial<Record<"finished" | "abandoned" | "installed" | "igdb", string>> }[] = [
  { value: "", label: "Todos", set: {} },
  { value: "fila", label: "Na fila", set: { finished: "false", abandoned: "false" } },
  { value: "instalados", label: "Instalados", set: { installed: "true", finished: "false", abandoned: "false" } },
  { value: "terminados", label: "Terminados", set: { finished: "true" } },
  { value: "abandonados", label: "Abandonados", set: { abandoned: "true" } },
  { value: "sem-igdb", label: "Sem IGDB", set: { igdb: "false" } },
];

// ligado ao IGDB: página do jogo (todas as cópias e troféus); sem IGDB: formulário da cópia
const gameHref = (g: Game) => (g.title_id != null ? `/jogo/${g.title_id}` : `/jogos/${g.id}`);

/** Cópia cadastrada à mão: nenhum sync mexe nela. */
const manualPill = (g: Game) =>
  g.auto_sync ? null : (
    <Pill tone="neutral" title="Cadastrada à mão: só você altera, os syncs não mexem nela">
      Manual
    </Pill>
  );

/** "Sai 31/12": a cópia do Game Pass está na lista de saída do catálogo. */
function leavingPill(items: Game[]) {
  const d = items.map((i) => i.gamepass_leaving_at).find(Boolean);
  return d ? (
    <Pill tone="warn" title="Data de saída do Game Pass">
      Sai {fmtDay(d)}
    </Pill>
  ) : null;
}

const modalityTone = (m: string) => (m === "Licença" ? "ok" : m === "Demo" ? "neutral" : m === "Free to play" ? "warn" : "info");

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
