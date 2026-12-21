"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { AccountAvatar } from "@/components/AccountAvatar";
import { TitleRow, toView, type Source, type TitleView } from "@/components/TrophyRows";
import { api, fmtDay, fmtHours, patch, type Account, type Game, type TitleDetail, type TrophyLink } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { Button, ButtonLink, Card, KeyCard, PageHeader, Pill, PlatformBadge, SearchField, StatusToggles, type StatusField } from "@/ui";

const PLATFORMS: { source: Source; label: string; kind: string; perfect: string; wide: boolean }[] = [
  { source: "psn", label: "PlayStation", kind: "Troféus", perfect: "Platinado", wide: false },
  { source: "steam", label: "Steam", kind: "Conquistas", perfect: "100%", wide: true },
  { source: "xbox", label: "Xbox", kind: "Conquistas", perfect: "100%", wide: false },
];

/**
 * Página de um jogo (título do IGDB): as cópias que você tem em cada loja e
 * conta, com o status de cada uma, e os troféus/conquistas ligados em cada
 * plataforma. Jogos sem IGDB não têm esta página (abrem o formulário da cópia).
 */
export default function TitlePage() {
  const { id } = useParams<{ id: string }>();
  const { data, setData, error, reload } = useFetch<TitleDetail>(`titles/${id}`);
  const accounts = useFetch<Account[]>("accounts").data;
  // muda a cada ligação/desligação: remonta a busca de troféus para atualizar
  const [linkVersion, setLinkVersion] = useState(0);
  const accountByName = useMemo(() => new Map((accounts ?? []).map((a) => [a.name, a])), [accounts]);

  const views = useMemo(() => {
    if (!data) return null;
    return {
      psn: toView("psn", { accounts: [], titles: data.psn }, null, null).titles,
      steam: toView("steam", null, { accounts: [], titles: data.steam }, null).titles,
      xbox: toView("xbox", null, null, { accounts: [], titles: data.xbox }).titles,
    };
  }, [data]);

  async function setFlag(game: Game, field: StatusField, on: boolean) {
    const changes: Partial<Game> = { [field]: on };
    // terminado e abandonado se excluem
    if (on && field === "finished") changes.abandoned = false;
    if (on && field === "abandoned") changes.finished = false;
    const updated = await patch<Game>("games", game.id, changes);
    setData((d) => (d ? { ...d, copies: d.copies.map((g) => (g.id === game.id ? updated : g)) } : d));
  }

  async function link(t: { platform: Source; account: string; key: string }, titleId: number | null) {
    await api("trophy-links", { method: "PUT", body: JSON.stringify({ platform: t.platform, account: t.account, key: t.key, title_id: titleId }) });
    reload();
    setLinkVersion((v) => v + 1);
  }

  if (error) return <p className="error">{error}</p>;
  if (!data || !views) return <p className="muted">Carregando…</p>;
  const { title, copies } = data;
  const year = title.release_date ? new Date(title.release_date).getUTCFullYear() : null;
  const trophyCount = views.psn.length + views.steam.length + views.xbox.length;
  const platform = copies[0]?.platforms[0] ?? title.platforms[0];

  return (
    <>
      <PageHeader
        title={title.name || `IGDB #${title.igdb_id}`}
        subtitle={[year, title.hours != null ? `${fmtHours(title.hours)} pra terminar${title.hours_from_parent ? " (do jogo principal)" : ""}` : null].filter(Boolean).join(" · ") || null}
        actions={
          title.url ? (
            <ButtonLink variant="secondary" icon="external" href={title.url} target="_blank" rel="noreferrer">
              IGDB
            </ButtonLink>
          ) : null
        }
      />

      <div className="title-hero">
        <KeyCard title={title.name} cover={title.cover_url} platform={platform} />
        <dl className="title-facts">
          <dt>Plataformas</dt>
          <dd>
            <div className="badges">
              {title.platforms.length ? title.platforms.map((p) => <PlatformBadge key={p} platform={p} />) : "—"}
            </div>
          </dd>
          <dt>Na coleção</dt>
          <dd>
            {copies.length} {copies.length === 1 ? "cópia" : "cópias"}
          </dd>
          <dt>Troféus e conquistas</dt>
          <dd>
            {trophyCount} {trophyCount === 1 ? "jogo ligado" : "jogos ligados"}
          </dd>
        </dl>
      </div>

      <h2 className="section-title">Na coleção</h2>
      {copies.length ? (
        <div className="table-card">
          <table className="table games">
            <thead>
              <tr>
                <th>Cópia</th>
                <th>Modalidade</th>
                <th>Console</th>
                <th>Status</th>
                <th>Conta</th>
                <th>
                  <span className="ui-sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {copies.map((g) => (
                <tr key={g.id}>
                  <td>
                    <div className="game-cell">
                      <KeyCard compact title={g.title} cover={g.cover_url} platform={g.platforms[0]} />
                      <div>
                        <span className="game-title">{g.title}</span>
                        <div className="game-sub">
                          <span>{g.store}</span>
                          {g.backlog ? <Pill tone="info">No backlog</Pill> : null}
                          {g.auto_sync ? null : (
                            <Pill tone="neutral" title="Cadastrada à mão: só você altera, os syncs não mexem nela">
                              Manual
                            </Pill>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="badges">
                      <Pill tone="neutral">{g.modality}</Pill>
                      {g.gamepass_leaving_at ? <Pill tone="warn">Sai do Game Pass {fmtDay(g.gamepass_leaving_at)}</Pill> : null}
                    </div>
                  </td>
                  <td>
                    <div className="badges">
                      {g.platforms.map((p) => (
                        <PlatformBadge key={p} platform={p} />
                      ))}
                    </div>
                  </td>
                  <td>
                    <StatusToggles value={g} onToggle={(f) => setFlag(g, f, !g[f])} name={`${g.title} (${g.store})`} />
                  </td>
                  <td>
                    <div className="avatars">
                      {g.accounts.map((name) => (
                        <AccountAvatar key={name} name={name} account={accountByName.get(name)} href={`/jogos?account=${encodeURIComponent(name)}`} />
                      ))}
                    </div>
                  </td>
                  <td>
                    <div className="row-actions">
                      <ButtonLink variant="ghost" size="sm" className="keep" href={`/jogos/${g.id}`} title="Editar esta cópia">
                        Editar
                      </ButtonLink>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Card>
          <p className="muted" style={{ margin: 0 }}>
            Nenhuma cópia na coleção: este jogo só aparece pelos troféus/conquistas.
          </p>
        </Card>
      )}

      {PLATFORMS.map((p) => {
        const rows = views[p.source];
        if (!rows.length) return null;
        return (
          <section key={p.source}>
            <h2 className="section-title">
              {p.label} · {p.kind.toLowerCase()}
            </h2>
            <div className="table-card">
              <table className="table trophy-table">
                <thead>
                  <tr>
                    <th>Jogo</th>
                    <th style={{ width: "24%" }}>Progresso</th>
                    <th>{p.kind}</th>
                    <th>Conta</th>
                    <th className="num">Último</th>
                    <th>
                      <span className="ui-sr-only">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t: TitleView) => (
                    <TitleRow
                      key={t.key}
                      t={t}
                      wide={p.wide}
                      perfectLabel={p.perfect}
                      showAccount
                      action={
                        <Button variant="ghost" size="sm" icon="x" aria-label={`Desligar ${t.name} (${t.account})`} title="Não é este jogo: desliga (a ligação automática não volta a ligar)" onClick={() => link({ platform: t.platform, account: t.account, key: t.rawKey }, null)}>
                          Desligar
                        </Button>
                      }
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      <LinkTrophies key={linkVersion} titleId={title.id} initial={title.name} onLink={(t) => link(t, title.id)} />
    </>
  );
}

/** Busca jogos de troféus/conquistas (de qualquer conta) para ligar a este título. */
function LinkTrophies({ titleId, initial, onLink }: { titleId: number; initial: string; onLink: (t: TrophyLink) => Promise<void> }) {
  const [q, setQ] = useState(initial);
  const [term, setTerm] = useState(initial);
  const found = useFetch<TrophyLink[]>(term.trim() ? `trophy-links?q=${encodeURIComponent(term.trim())}` : null);
  const list = (found.data ?? []).filter((t) => t.title_ref !== titleId);
  const label = (p: TrophyLink["platform"]) => PLATFORMS.find((x) => x.source === p)!.label;

  return (
    <section>
      <h2 className="section-title">Ligar troféus ou conquistas</h2>
      <p className="muted small">
        O sync liga sozinho pelo nome (e pelo app id na Steam). Se faltou algum, busque aqui; ligar move o jogo para este título.
      </p>
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setTerm(q);
        }}
      >
        <SearchField label="Buscar jogo de troféus" placeholder="Nome do jogo nos troféus…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit" icon="search">
          Buscar
        </Button>
      </form>
      {found.error ? <p className="error">{found.error}</p> : null}
      {term.trim() && found.data ? (
        list.length ? (
          <div className="table-card">
            <table className="table">
              <tbody>
                {list.map((t) => (
                  <tr key={`${t.platform}:${t.account}:${t.key}`}>
                    <td>
                      <div className="trophy-game">
                        {t.icon_url ? <img className="trophy-game__icon" src={t.icon_url} alt="" loading="lazy" /> : <span className="trophy-game__icon" />}
                        <div>
                          <div className="trophy-game__name">{t.name}</div>
                          <div className="muted small">
                            {label(t.platform)} · {t.account}
                            {t.title_ref != null ? (
                              <>
                                {" · ligado a "}
                                <Link href={`/jogo/${t.title_ref}`}>outro jogo</Link>
                              </>
                            ) : (
                              " · sem ligação"
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="num">
                      <Button size="sm" icon="link" onClick={() => onLink(t)}>
                        Ligar aqui
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">Nada encontrado fora deste jogo.</p>
        )
      ) : null}
    </section>
  );
}
