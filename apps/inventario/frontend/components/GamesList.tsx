"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { fmtHours, patch, type Account, type Game } from "@/lib/api";
import { useFetch, useMeta } from "@/lib/hooks";
import { rememberListQuery } from "@/lib/listQuery";
import { AccountAvatar } from "./AccountAvatar";
import { Img } from "./Img";
import { MultiSelect } from "./MultiSelect";

const FILTERS = ["q", "platform", "store", "modality", "account", "finished", "installed", "sort"] as const;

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
  ["-updated", "Editados recentemente"],
  ["-created", "Adicionados recentemente"],
];

export function GamesList() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const meta = useMeta();
  // Tudo que define a lista mora na URL: filtros, ordenação e a vista (view=capas).
  const view = params.get("view") === "capas" ? "grid" : "table";
  const urlQ = params.get("q") ?? "";
  const [q, setQ] = useState(urlQ);

  const query = useMemo(() => {
    const p = new URLSearchParams();
    for (const k of FILTERS) for (const v of params.getAll(k)) if (v) p.append(k, v);
    return p.toString();
  }, [params]);

  const { data: games, setData, error, loading } = useFetch<Game[]>(`games${query ? `?${query}` : ""}`);
  const accounts = useFetch<Account[]>("accounts").data;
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

  function clearFilters() {
    setQ("");
    setParams({}, params.get("view") ? `view=${params.get("view")}` : "");
  }

  async function toggle(game: Game, field: "installed" | "finished") {
    const updated = await patch<Game>("games", game.id, { [field]: !game[field] });
    setData((list) => list?.map((g) => (g.id === game.id ? updated : g)) ?? null);
  }

  const totalHours = (games ?? []).filter((g) => !g.finished).reduce((s, g) => s + (g.hours_to_beat ?? 0), 0);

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
        <h1>Jogos</h1>
        <Link className="btn primary" href="/jogos/novo">
          + Novo jogo
        </Link>
      </div>

      <div className="filters">
        <input type="search" placeholder="Buscar título…" value={q} onChange={(e) => setQ(e.target.value)} />
        {multi("platform", "Todos os consoles", meta.platforms)}
        {multi("store", "Todas as lojas", meta.stores)}
        {multi("modality", "Todas as modalidades", meta.modalities)}
        {multi("account", "Todas as contas", meta.accounts)}
        <select value={params.get("finished") ?? ""} onChange={(e) => setFilter("finished", e.target.value)}>
          <option value="">Terminado?</option>
          <option value="true">Terminados</option>
          <option value="false">Faltam terminar</option>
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
        {query ? (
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
            <Link key={g.id} href={`/jogos/${g.id}`} className={`tile ${g.finished ? "done" : ""}`}>
              {g.cover_url ? <img src={g.cover_url} alt="" loading="lazy" /> : <div className="noimg">{g.title}</div>}
              <div className="tile-title">{g.title}</div>
              <div className="tile-sub">
                {g.platforms.join(", ")} · {fmtHours(g.hours_to_beat)}
              </div>
            </Link>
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
              {th("accounts", "Conta")}
            </tr>
          </thead>
          <tbody>
            {(games ?? []).map((g) => (
              <tr key={g.id} className={g.finished ? "done" : ""}>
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
                  <div className="avatars">
                    {g.accounts.map((name) => (
                      <AccountAvatar key={name} name={name} account={accountByName.get(name)} href={`/jogos?account=${encodeURIComponent(name)}`} />
                    ))}
                  </div>
                </td>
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
