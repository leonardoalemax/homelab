"use client";

import { useMemo, useState } from "react";
import { api, fmtDate, type Meta, type Trophies, type TrophyAccount, type TrophyTitle } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { Button, Card, FilterTabs, PageHeader, Pill, PlatformBadge, ProgressBar, SearchField, TrophyCounts } from "@/ui";

type SyncReply = { accounts: { account: string; titles: number; trophy_level: number }[]; errors: string[] };

const SORTS: [string, string][] = [
  ["recent", "Jogados recentemente"],
  ["progress", "Mais completos"],
  ["-progress", "Menos completos"],
  ["name", "Nome A–Z"],
];

export default function TrophiesPage() {
  const meta = useFetch<Meta>("meta").data ?? {};
  const psnEnabled = Boolean(meta.integrations?.includes("psn"));
  const { data, error, loading, reload } = useFetch<Trophies>("trophies");
  const [account, setAccount] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("recent");
  const [sync, setSync] = useState<{ busy?: boolean; ok?: string; errors?: string[] }>({});

  async function runSync() {
    setSync({ busy: true });
    try {
      const res = await api<SyncReply>("sync/trophies", { method: "POST" });
      const ok = res.accounts.map((a) => `${a.account}: nível ${a.trophy_level}, ${a.titles} jogos`).join(" · ");
      setSync({ ok: `Troféus atualizados — ${ok}.`, errors: res.errors });
      reload();
    } catch (e) {
      setSync({ errors: [(e as Error).message] });
    }
  }

  const accounts = data?.accounts ?? [];
  const titles = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = (data?.titles ?? []).filter((t) => (!account || t.account === account) && (!term || t.name.toLowerCase().includes(term)));
    const by: Record<string, (a: TrophyTitle, b: TrophyTitle) => number> = {
      recent: (a, b) => (b.last_updated ?? "").localeCompare(a.last_updated ?? ""),
      progress: (a, b) => b.progress - a.progress,
      "-progress": (a, b) => a.progress - b.progress,
      name: (a, b) => a.name.localeCompare(b.name, "pt-BR"),
    };
    return [...list].sort(by[sort]);
  }, [data, account, q, sort]);
  const platinums = titles.filter((t) => t.earned_platinum > 0).length;

  return (
    <>
      <PageHeader
        title="Troféus"
        subtitle="Troféus das suas contas da PSN. O sync é separado do da biblioteca."
        actions={
          <Button
            variant="primary"
            icon="trophy"
            onClick={runSync}
            disabled={sync.busy || !psnEnabled}
            title={psnEnabled ? "Lê nível, troféus e jogos de cada conta da PSN configurada" : "Configure INVENTARIO_PSN_NPSSO no .env do homelab"}
          >
            {sync.busy ? "Sincronizando…" : "Sincronizar troféus"}
          </Button>
        }
      />

      {!psnEnabled && meta.integrations ? (
        <p className="notice ttb-msg">
          Nenhuma conta da PSN configurada. Ponha um NPSSO por conta em <code>INVENTARIO_PSN_NPSSO</code> (separados por vírgula) e reinicie a API.
        </p>
      ) : null}
      {sync.ok ? <p className="notice ttb-msg">{sync.ok}</p> : null}
      {sync.errors?.length ? (
        <div className="error ttb-msg">
          {sync.errors.length === 1 ? sync.errors[0] : <ul className="plain-list">{sync.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        </div>
      ) : null}
      {error ? <p className="error">{error}</p> : null}

      {accounts.length ? (
        <div className="trophy-accounts">
          {accounts.map((a) => (
            <AccountCard key={a.account} a={a} active={account === a.account} onPick={() => setAccount(account === a.account ? "" : a.account)} />
          ))}
        </div>
      ) : !loading && !error ? (
        <Card>
          <p className="muted" style={{ margin: 0 }}>
            Nenhum troféu ainda. {psnEnabled ? "Clique em “Sincronizar troféus”." : ""}
          </p>
        </Card>
      ) : null}

      {accounts.length ? (
        <>
          <div className="filters trophy-filters">
            {accounts.length > 1 ? (
              <FilterTabs
                label="Conta"
                value={account}
                onChange={setAccount}
                tabs={[{ value: "", label: "Todas" }, ...accounts.map((a) => ({ value: a.account, label: a.account, count: a.games }))]}
              />
            ) : null}
            <SearchField label="Buscar jogo" placeholder="Buscar jogo…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select aria-label="Ordenar" value={sort} onChange={(e) => setSort(e.target.value)}>
              {SORTS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <p className="list-meta">
            {titles.length} {titles.length === 1 ? "jogo" : "jogos"} · {platinums} {platinums === 1 ? "platinado" : "platinados"}
          </p>
          <div className="table-card">
            <table className="table trophy-table">
              <thead>
                <tr>
                  <th>Jogo</th>
                  <th style={{ width: "24%" }}>Progresso</th>
                  <th>Troféus</th>
                  {accounts.length > 1 ? <th>Conta</th> : null}
                  <th className="num">Último troféu</th>
                </tr>
              </thead>
              <tbody>
                {titles.map((t) => (
                  <TitleRow key={`${t.account}:${t.np_communication_id}`} t={t} showAccount={accounts.length > 1} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </>
  );
}

function AccountCard({ a, active, onPick }: { a: TrophyAccount; active: boolean; onPick: () => void }) {
  return (
    <button type="button" className="ui-card trophy-account" aria-pressed={active} onClick={onPick} title="Filtrar pelos jogos desta conta">
      <div className="trophy-account__head">
        {a.avatar_url ? <img className="trophy-account__avatar" src={a.avatar_url} alt="" /> : <span className="trophy-account__avatar" />}
        <div>
          <div className="trophy-account__name">{a.account}</div>
          <div className="muted small">
            {a.games} jogos · sincronizado {fmtDate(a.synced_at)}
          </div>
        </div>
        <div className="trophy-account__level" title={`Nível ${a.trophy_level}, ${a.progress}% para o próximo`}>
          <span>Nível</span>
          {a.trophy_level}
        </div>
      </div>
      <ProgressBar
        height={8}
        segments={[
          { value: a.progress, tone: "info", label: "% para o próximo nível" },
          { value: 100 - a.progress, tone: "rest", label: "% restante" },
        ]}
      />
      <TrophyCounts earned={a} />
    </button>
  );
}

function TitleRow({ t, showAccount }: { t: TrophyTitle; showAccount: boolean }) {
  const earned = { platinum: t.earned_platinum, gold: t.earned_gold, silver: t.earned_silver, bronze: t.earned_bronze };
  const defined = { platinum: t.defined_platinum, gold: t.defined_gold, silver: t.defined_silver, bronze: t.defined_bronze };
  return (
    <tr>
      <td>
        <div className="trophy-game">
          {t.icon_url ? <img className="trophy-game__icon" src={t.icon_url} alt="" loading="lazy" /> : <span className="trophy-game__icon" />}
          <div>
            <div className="trophy-game__name">
              {t.name}
              {t.earned_platinum > 0 ? <Pill tone="info">Platinado</Pill> : t.progress === 100 ? <Pill tone="ok">100%</Pill> : null}
            </div>
            <div className="badges">
              {t.platforms.map((p) => (
                <PlatformBadge key={p} platform={p} />
              ))}
            </div>
          </div>
        </div>
      </td>
      <td>
        <div className="trophy-progress">
          <ProgressBar height={8} segments={[{ value: t.progress, tone: "ok", label: "% concluído" }, { value: 100 - t.progress, tone: "rest", label: "% restante" }]} />
          <span>{t.progress}%</span>
        </div>
      </td>
      <td>
        <TrophyCounts earned={earned} defined={defined} size="sm" />
      </td>
      {showAccount ? <td className="nowrap">{t.account}</td> : null}
      <td className="num muted small">{t.last_updated ? fmtDate(t.last_updated, false) : "—"}</td>
    </tr>
  );
}
