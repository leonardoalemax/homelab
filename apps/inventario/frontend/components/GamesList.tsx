"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { fmtHours, patch, type Account, type Game } from "@/lib/api";
import { useFetch, useMeta } from "@/lib/hooks";
import { AccountAvatar } from "./AccountAvatar";
import { Img } from "./Img";

const FILTERS = ["q", "platform", "store", "modality", "account", "finished", "installed", "sort"] as const;

export function GamesList() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const meta = useMeta();
  const [view, setView] = useState<"grid" | "table">("table");
  const [q, setQ] = useState(params.get("q") ?? "");

  const query = useMemo(() => {
    const p = new URLSearchParams();
    for (const k of FILTERS) {
      const v = params.get(k);
      if (v) p.set(k, v);
    }
    return p.toString();
  }, [params]);

  const { data: games, setData, error, loading } = useFetch<Game[]>(`games${query ? `?${query}` : ""}`);
  const accounts = useFetch<Account[]>("accounts").data;
  const accountByName = useMemo(() => new Map((accounts ?? []).map((a) => [a.name, a])), [accounts]);

  useEffect(() => {
    const saved = localStorage.getItem("games-view");
    if (saved === "grid" || saved === "table") setView(saved);
  }, []);

  // busca com debounce
  useEffect(() => {
    if ((params.get("q") ?? "") === q) return;
    const t = setTimeout(() => setFilter("q", q), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  function setFilter(key: string, value: string) {
    const p = new URLSearchParams(params.toString());
    if (value) p.set(key, value);
    else p.delete(key);
    router.replace(`${pathname}${p.size ? `?${p}` : ""}`, { scroll: false });
  }

  function changeView(v: "grid" | "table") {
    setView(v);
    localStorage.setItem("games-view", v);
  }

  async function toggle(game: Game, field: "installed" | "finished") {
    const updated = await patch<Game>("games", game.id, { [field]: !game[field] });
    setData((list) => list?.map((g) => (g.id === game.id ? updated : g)) ?? null);
  }

  const totalHours = (games ?? []).filter((g) => !g.finished).reduce((s, g) => s + (g.hours_to_beat ?? 0), 0);

  const select = (key: string, label: string, options: string[] = []) => (
    <select value={params.get(key) ?? ""} onChange={(e) => setFilter(key, e.target.value)}>
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );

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
        {select("platform", "Todos os consoles", meta.platforms)}
        {select("store", "Todas as lojas", meta.stores)}
        {select("modality", "Todas as modalidades", meta.modalities)}
        {select("account", "Todas as contas", meta.accounts)}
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
          <option value="">Ordenar: título</option>
          <option value="hours">Mais curtos</option>
          <option value="-hours">Mais longos</option>
          <option value="updated">Editados recentemente</option>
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
            <a href={pathname} onClick={() => setQ("")}>
              limpar filtros
            </a>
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
              <th>Título</th>
              <th>Modalidade</th>
              <th>Console</th>
              <th className="num">Tempo</th>
              <th>Instalado</th>
              <th>Terminado</th>
              <th>Conta</th>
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
