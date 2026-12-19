"use client";

import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { fmtDate, type Achievements, type Meta, type Trophies, type XboxAchievements } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { useSyncJob, type SyncJobStatus } from "@/lib/syncJob";
import {
  Button,
  ButtonLink,
  Card,
  FilterTabs,
  Icon,
  PageHeader,
  Pill,
  PlatformBadge,
  ProgressBar,
  SearchField,
  SegmentedControl,
  TrophyCounts,
} from "@/ui";

type Source = "psn" | "steam" | "xbox";

/** Página que a extensão do Chrome lê para sincronizar o Xbox. */
// a extensão lê o perfil (play.xbox.com/user/<gamertag>): a home tem o link "Perfil" no avatar
const XBOX_SYNC_URL = "https://play.xbox.com/";

/** Conta e jogo num formato só, para PSN (troféus) e Steam (conquistas). */
type AccountView = {
  name: string;
  avatar: string | null;
  level: number;
  levelLabel: string;
  levelHint: string;
  progress?: number;
  games: number;
  syncedAt: string;
  counts: ReactNode;
};
type TitleView = {
  key: string;
  account: string;
  name: string;
  icon: string | null;
  platforms: string[];
  progress: number;
  perfect: boolean;
  counts: ReactNode;
  last: string | null;
};

const SOURCES = {
  psn: {
    label: "PlayStation",
    integration: "psn",
    sync: "sync/trophies" as string | null,
    button: "Sincronizar troféus",
    perfect: "Platinado",
    subtitle: "Troféus das suas contas da PSN. O sync é separado do da biblioteca.",
    notConfigured: (
      <>
        Nenhuma conta da PSN configurada. Ponha um NPSSO por conta em <code>INVENTARIO_PSN_NPSSO</code> (separados por vírgula) e reinicie a API.
      </>
    ),
  },
  steam: {
    label: "Steam",
    integration: "steam",
    sync: "sync/achievements",
    button: "Sincronizar conquistas",
    perfect: "100%",
    subtitle: "Conquistas das suas contas Steam (jogos já jogados que têm conquistas). O sync é separado do da biblioteca.",
    notConfigured: (
      <>
        Steam não configurada. Preencha <code>INVENTARIO_STEAM_API_KEY</code> e <code>INVENTARIO_STEAM_IDS</code> e reinicie a API.
      </>
    ),
  },
  xbox: {
    label: "Xbox",
    integration: "",
    sync: null,
    button: "Abrir Xbox",
    perfect: "100%",
    subtitle: "Conquistas das suas contas Xbox. O sync é feito pela extensão do Chrome, no seu perfil em play.xbox.com.",
    notConfigured: null,
  },
};

const SORTS: [string, string][] = [
  ["recent", "Mais recentes"],
  ["progress", "Mais completos"],
  ["-progress", "Menos completos"],
  ["name", "Nome A–Z"],
];

export default function TrophiesPage() {
  return (
    <Suspense>
      <TrophiesView />
    </Suspense>
  );
}

function TrophiesView() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const fonte = params.get("fonte");
  const source: Source = fonte === "steam" || fonte === "xbox" ? fonte : "psn";
  const cfg = SOURCES[source];

  const meta = useFetch<Meta>("meta").data;
  const enabled = source === "xbox" || Boolean(meta?.integrations?.includes(cfg.integration));
  const psn = useFetch<Trophies>(source === "psn" ? "trophies" : null);
  const steam = useFetch<Achievements>(source === "steam" ? "achievements" : null);
  const xbox = useFetch<XboxAchievements>(source === "xbox" ? "xbox-achievements" : null);
  const current = source === "psn" ? psn : source === "steam" ? steam : xbox;

  const [account, setAccount] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("recent");
  const job = useSyncJob(cfg.sync ?? "", current.reload, enabled && Boolean(cfg.sync));

  function pickSource(s: Source) {
    setAccount("");
    router.replace(s === "psn" ? path : `${path}?fonte=${s}`, { scroll: false });
  }

  const { accounts, titles: allTitles } = useMemo(() => toView(source, psn.data, steam.data, xbox.data), [source, psn.data, steam.data, xbox.data]);
  const titles = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = allTitles.filter((t) => (!account || t.account === account) && (!term || t.name.toLowerCase().includes(term)));
    const by: Record<string, (a: TitleView, b: TitleView) => number> = {
      recent: (a, b) => (b.last ?? "").localeCompare(a.last ?? ""),
      progress: (a, b) => b.progress - a.progress,
      "-progress": (a, b) => a.progress - b.progress,
      name: (a, b) => a.name.localeCompare(b.name, "pt-BR"),
    };
    return [...list].sort(by[sort]);
  }, [allTitles, account, q, sort]);
  const perfect = titles.filter((t) => t.perfect).length;

  return (
    <>
      <PageHeader
        title="Troféus"
        subtitle={cfg.subtitle}
        actions={
          cfg.sync ? (
            <Button
              variant="primary"
              icon="trophy"
              onClick={job.start}
              disabled={job.running || !enabled}
              title={enabled ? `Lê as contas ${cfg.label} configuradas` : "Integração não configurada no .env do homelab"}
            >
              {job.running ? "Sincronizando…" : cfg.button}
            </Button>
          ) : (
            <ButtonLink variant="primary" icon="external" href={XBOX_SYNC_URL} target="_blank" rel="noreferrer" title="A extensão do Chrome lê as conquistas nessa página">
              {cfg.button}
            </ButtonLink>
          )
        }
      />

      <div className="trophy-source">
        <SegmentedControl
          label="Plataforma"
          value={source}
          onChange={pickSource}
          options={[
            { value: "psn", label: "PlayStation" },
            { value: "steam", label: "Steam" },
            { value: "xbox", label: "Xbox" },
          ]}
        />
      </div>

      {!enabled && meta ? <p className="notice ttb-msg">{cfg.notConfigured}</p> : null}
      {job.status ? <SyncStatus st={job.status} source={source} /> : null}
      {job.error ? <p className="error ttb-msg">{job.error}</p> : null}
      {current.error ? <p className="error">{current.error}</p> : null}

      {accounts.length ? (
        <div className="trophy-accounts">
          {accounts.map((a) => (
            <AccountCard key={a.name} a={a} active={account === a.name} onPick={() => setAccount(account === a.name ? "" : a.name)} />
          ))}
        </div>
      ) : !current.loading && !current.error ? (
        <Card>
          <p className="muted" style={{ margin: 0 }}>
            Nada sincronizado ainda.{" "}
            {source === "xbox"
              ? "Com a extensão do inventário instalada, abra o seu perfil em play.xbox.com logado na conta: a janela da extensão lê as conquistas e o Game Pass e sincroniza. Os jogos comprados vêm do histórico de pedidos da conta Microsoft."
              : enabled
                ? `Clique em “${cfg.button}”.`
                : ""}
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
                tabs={[{ value: "", label: "Todas" }, ...accounts.map((a) => ({ value: a.name, label: a.name, count: a.games }))]}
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
            {titles.length} {titles.length === 1 ? "jogo" : "jogos"} · {perfect} {source === "psn" ? (perfect === 1 ? "platinado" : "platinados") : "com 100%"}
          </p>
          <div className="table-card">
            <table className="table trophy-table">
              <thead>
                <tr>
                  <th>Jogo</th>
                  <th style={{ width: "24%" }}>Progresso</th>
                  <th>{source === "psn" ? "Troféus" : "Conquistas"}</th>
                  {accounts.length > 1 ? <th>Conta</th> : null}
                  <th className="num">{source === "psn" ? "Último troféu" : source === "xbox" ? "Jogado em" : "Última conquista"}</th>
                </tr>
              </thead>
              <tbody>
                {titles.map((t) => (
                  <TitleRow key={t.key} t={t} wide={source === "steam"} perfectLabel={cfg.perfect} showAccount={accounts.length > 1} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </>
  );
}

function toView(
  source: Source,
  psn: Trophies | null,
  steam: Achievements | null,
  xbox: XboxAchievements | null,
): { accounts: AccountView[]; titles: TitleView[] } {
  if (source === "xbox") {
    return {
      accounts: (xbox?.accounts ?? []).map((a) => ({
        name: a.account,
        avatar: a.avatar_url,
        level: a.gamerscore,
        levelLabel: "Gamerscore",
        levelHint: `${a.gamerscore.toLocaleString("pt-BR")} de gamerscore`,
        games: a.games,
        syncedAt: a.synced_at,
        counts: (
          <ul className="ui-trophies" aria-label="Conquistas">
            <li className="ui-trophy ui-trophy--gold" title="Conquistas desbloqueadas">
              <Icon name="trophy" size={16} strokeWidth={2.4} />
              {a.achievements.toLocaleString("pt-BR")} conquistas
            </li>
            <li className="ui-trophy ui-trophy--platinum" title="Jogos com todas as conquistas">
              <Icon name="check" size={16} strokeWidth={2.4} />
              {a.perfect_games} com 100%
            </li>
          </ul>
        ),
      })),
      titles: (xbox?.titles ?? []).map((t) => ({
        key: `${t.account}:${t.title_id}`,
        account: t.account,
        name: t.name,
        icon: t.icon_url,
        platforms: t.platforms,
        progress: t.progress,
        perfect: t.total > 0 && t.achieved === t.total,
        counts: (
          <ul className="ui-trophies ui-trophies--sm">
            <li className={`ui-trophy ui-trophy--gold ${t.achieved === t.total ? "" : "ui-trophy--pending"}`} title="Conquistas">
              <Icon name="trophy" size={13} strokeWidth={2.4} />
              <span className="ui-trophy__n">
                {t.achieved}/{t.total}
              </span>
            </li>
            <li className={`ui-trophy ui-trophy--gs ${t.gamerscore === t.gamerscore_total ? "" : "ui-trophy--pending"}`} title="Gamerscore">
              <span className="ui-gs">G</span>
              <span className="ui-trophy__n">
                {t.gamerscore}/{t.gamerscore_total}
              </span>
            </li>
          </ul>
        ),
        last: t.last_played,
      })),
    };
  }
  if (source === "psn") {
    return {
      accounts: (psn?.accounts ?? []).map((a) => ({
        name: a.account,
        avatar: a.avatar_url,
        level: a.trophy_level,
        levelLabel: "Nível",
        levelHint: `Nível ${a.trophy_level}, ${a.progress}% para o próximo`,
        progress: a.progress,
        games: a.games,
        syncedAt: a.synced_at,
        counts: <TrophyCounts earned={a} />,
      })),
      titles: (psn?.titles ?? []).map((t) => ({
        key: `${t.account}:${t.np_communication_id}`,
        account: t.account,
        name: t.name,
        icon: t.icon_url,
        platforms: t.platforms,
        progress: t.progress,
        perfect: t.earned_platinum > 0,
        counts: (
          <TrophyCounts
            size="sm"
            earned={{ platinum: t.earned_platinum, gold: t.earned_gold, silver: t.earned_silver, bronze: t.earned_bronze }}
            defined={{ platinum: t.defined_platinum, gold: t.defined_gold, silver: t.defined_silver, bronze: t.defined_bronze }}
          />
        ),
        last: t.last_updated,
      })),
    };
  }
  return {
    accounts: (steam?.accounts ?? []).map((a) => ({
      name: a.account,
      avatar: a.avatar_url,
      level: a.steam_level,
      levelLabel: "Nível",
      levelHint: `Nível ${a.steam_level} na Steam`,
      games: a.games,
      syncedAt: a.synced_at,
      counts: (
        <ul className="ui-trophies" aria-label="Conquistas">
          <li className="ui-trophy ui-trophy--gold" title="Conquistas desbloqueadas">
            <Icon name="trophy" size={16} strokeWidth={2.4} />
            {a.achievements.toLocaleString("pt-BR")} conquistas
          </li>
          <li className="ui-trophy ui-trophy--platinum" title="Jogos com todas as conquistas">
            <Icon name="check" size={16} strokeWidth={2.4} />
            {a.perfect_games} com 100%
          </li>
        </ul>
      ),
    })),
    titles: (steam?.titles ?? []).map((t) => ({
      key: `${t.account}:${t.app_id}`,
      account: t.account,
      name: t.name,
      icon: t.icon_url,
      platforms: ["PC"],
      progress: t.total ? Math.floor((t.achieved / t.total) * 100) : 0,
      perfect: t.total > 0 && t.achieved === t.total,
      counts: (
        <span className={`ui-trophy ui-trophy--gold ${t.achieved === t.total ? "" : "ui-trophy--pending"}`}>
          <Icon name="trophy" size={13} strokeWidth={2.4} />
          <span className="ui-trophy__n">
            {t.achieved}/{t.total}
          </span>
        </span>
      ),
      last: t.last_unlocked,
    })),
  };
}

function AccountCard({ a, active, onPick }: { a: AccountView; active: boolean; onPick: () => void }) {
  return (
    <button type="button" className="ui-card trophy-account" aria-pressed={active} onClick={onPick} title="Filtrar pelos jogos desta conta">
      <div className="trophy-account__head">
        <Avatar src={a.avatar} />
        <div>
          <div className="trophy-account__name">{a.name}</div>
          <div className="muted small">
            {a.games} {a.games === 1 ? "jogo" : "jogos"} · sincronizado {fmtDate(a.syncedAt)}
          </div>
        </div>
        <div className="trophy-account__level" title={a.levelHint}>
          <span>{a.levelLabel}</span>
          {a.level.toLocaleString("pt-BR")}
        </div>
      </div>
      {a.progress !== undefined ? (
        <ProgressBar
          height={8}
          segments={[
            { value: a.progress, tone: "info", label: "% para o próximo nível" },
            { value: 100 - a.progress, tone: "rest", label: "% restante" },
          ]}
        />
      ) : null}
      {a.counts}
    </button>
  );
}

function TitleRow({ t, wide, perfectLabel, showAccount }: { t: TitleView; wide: boolean; perfectLabel: string; showAccount: boolean }) {
  const iconCls = `trophy-game__icon ${wide ? "trophy-game__icon--wide" : ""}`;
  return (
    <tr>
      <td>
        <div className="trophy-game">
          {t.icon ? <img className={iconCls} src={t.icon} alt="" loading="lazy" onError={(e) => e.currentTarget.removeAttribute("src")} /> : <span className={iconCls} />}
          <div>
            <div className="trophy-game__name">
              {t.name}
              {t.perfect ? <Pill tone="info">{perfectLabel}</Pill> : null}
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
      <td>{t.counts}</td>
      {showAccount ? <td className="nowrap">{t.account}</td> : null}
      <td className="num muted small">{t.last ? fmtDate(t.last, false) : "—"}</td>
    </tr>
  );
}

/** Avatar da conta; sem imagem (ou se ela falhar, mesmo antes da hidratação) vira um círculo vazio. */
function Avatar({ src }: { src: string | null }) {
  const ref = useRef<HTMLImageElement>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) setBroken(true);
  }, [src]);
  if (!src || broken) return <span className="trophy-account__avatar" />;
  return <img ref={ref} className="trophy-account__avatar" src={src} alt="" onError={() => setBroken(true)} />;
}

/** Progresso do sync em segundo plano e, no fim, o resultado de cada conta. */
function SyncStatus({ st, source }: { st: SyncJobStatus; source: Source }) {
  const errors = st.errors.length ? (
    <div className="error ttb-msg">
      {st.errors.length === 1 ? st.errors[0] : <ul className="plain-list">{st.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
    </div>
  ) : null;
  if (st.running) {
    const pct = st.games_total ? Math.round((st.games_done / st.games_total) * 100) : 0;
    return (
      <>
        <div className="notice ttb-msg sync-progress">
          <div>
            <strong>Sincronizando{st.account ? ` ${st.account}` : ""}…</strong>{" "}
            {st.games_total ? `${st.games_done}/${st.games_total} jogos` : "lendo a conta"}
            {st.accounts_total > 1 ? ` · conta ${Math.min(st.accounts_done + 1, st.accounts_total)} de ${st.accounts_total}` : ""}
            {st.saved ? ` · ${st.saved} gravados` : ""}
          </div>
          <ProgressBar height={6} segments={[{ value: pct, tone: "info", label: "% lido" }, { value: 100 - pct, tone: "rest", label: "% restante" }]} />
        </div>
        {errors}
      </>
    );
  }
  const ok = st.accounts
    .map((a) => (source === "psn" ? `${a.account}: nível ${a.level}, ${a.games} jogos` : `${a.account}: ${a.achievements ?? 0} conquistas em ${a.games} jogos`))
    .join(" · ");
  return (
    <>
      {ok ? <p className="notice ttb-msg">Atualizado — {ok}.</p> : null}
      {errors}
    </>
  );
}
