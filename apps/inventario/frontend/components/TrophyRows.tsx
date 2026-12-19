import Link from "next/link";
import type { ReactNode } from "react";
import { fmtDate, type Achievements, type Trophies, type XboxAchievements } from "@/lib/api";
import { Icon, Pill, PlatformBadge, ProgressBar, TrophyCounts } from "@/ui";

// Jogos de troféus (PSN) e conquistas (Steam, Xbox) num formato só: usado na
// página de troféus e na página do jogo (/jogo/{id}).

export type Source = "psn" | "steam" | "xbox";

/** Conta e jogo num formato só, para PSN (troféus) e Steam (conquistas). */
export type AccountView = {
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
export type TitleView = {
  key: string;
  /** plataforma e id do jogo nela (np_communication_id, app_id, title_id): ligação manual */
  platform: Source;
  rawKey: string;
  /** título (jogo único) ligado: página /jogo/{titleRef} */
  titleRef: number | null;
  account: string;
  name: string;
  icon: string | null;
  platforms: string[];
  progress: number;
  perfect: boolean;
  counts: ReactNode;
  last: string | null;
};

export function toView(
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
        platform: "xbox",
        rawKey: t.title_id,
        titleRef: t.title_ref,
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
        platform: "psn",
        rawKey: t.np_communication_id,
        titleRef: t.title_ref,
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
      platform: "steam",
      rawKey: String(t.app_id),
      titleRef: t.title_ref,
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

export function TitleRow({
  t,
  wide,
  perfectLabel,
  showAccount,
  showLast = true,
  action,
}: {
  t: TitleView;
  wide: boolean;
  perfectLabel: string;
  showAccount: boolean;
  showLast?: boolean;
  /** célula extra no fim (ex.: desligar o jogo do título) */
  action?: ReactNode;
}) {
  const iconCls = `trophy-game__icon ${wide ? "trophy-game__icon--wide" : ""}`;
  return (
    <tr>
      <td>
        <div className="trophy-game">
          {t.icon ? <img className={iconCls} src={t.icon} alt="" loading="lazy" onError={(e) => e.currentTarget.removeAttribute("src")} /> : <span className={iconCls} />}
          <div>
            <div className="trophy-game__name">
              {t.titleRef != null && !action ? (
                <Link href={`/jogo/${t.titleRef}`} title="Abrir a página do jogo">
                  {t.name}
                </Link>
              ) : (
                t.name
              )}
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
      {showLast ? <td className="num muted small">{t.last ? fmtDate(t.last, false) : "—"}</td> : null}
      {action ? <td className="num">{action}</td> : null}
    </tr>
  );
}

