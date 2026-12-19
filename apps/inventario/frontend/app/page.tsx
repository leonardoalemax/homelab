"use client";

import Link from "next/link";
import { daysUntil, fmtDate, fmtHours, fmtMoney, type Game, type StatRow, type Stats, type Subscription } from "@/lib/api";
import { useFetch } from "@/lib/hooks";
import { ButtonLink, Card, KeyCard, PageHeader, Pill, ProgressBar, StatCard, platformTone } from "@/ui";

const pct = (n: number) => `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`;

export default function Dashboard() {
  const stats = useFetch<Stats>("stats");
  const subs = useFetch<Subscription[]>("subscriptions");
  // próximos da fila: instalados e ainda não terminados, os mais curtos primeiro
  const next = useFetch<Game[]>("games?backlog=true&installed=true&finished=false&abandoned=false&sort=hours");

  if (stats.error) return <p className="error">{stats.error}</p>;
  const s = stats.data;
  if (!s) return <p className="muted">Carregando…</p>;
  const t = s.total;
  const queue = t.remaining;

  return (
    <div className="dash">
      <PageHeader
        title="Dashboard"
        subtitle="Contas só com os jogos do backlog; cópias ligadas ao mesmo jogo do IGDB contam uma vez."
        actions={
          <ButtonLink href="/backlog" variant="secondary" icon="chevronRight">
            Abrir backlog
          </ButtonLink>
        }
      />

      <Card>
        <div className="dash-hero">
          <div className="dash-hero-main">
            <span className="dash-eyebrow">Progresso do backlog</span>
            <div className="dash-big">
              {pct(s.finished_pct)}
              <small>terminados</small>
            </div>
            <ProgressBar
              height={14}
              legend
              segments={[
                { value: t.finished, tone: "ok", label: "terminados" },
                { value: t.abandoned, tone: "bad", label: "abandonados" },
                { value: queue, tone: "rest", label: "na fila" },
              ]}
            />
          </div>
          <div className="dash-hero-side">
            <span className="dash-eyebrow">Pra zerar o resto</span>
            <div className="dash-big-side">{fmtHours(t.hours_remaining)}</div>
            <span className="muted small">
              {t.remaining_without_hours ? `${t.remaining_without_hours} ${t.remaining_without_hours === 1 ? "jogo" : "jogos"} da fila sem tempo informado` : "todos os jogos da fila têm tempo"}
            </span>
          </div>
        </div>
      </Card>

      <div className="dash-kpis">
        <StatCard value={t.games} label="Jogos no backlog" note="só licença" />
        <StatCard value={queue} label="Faltam terminar" note={t.games ? `${pct((queue / t.games) * 100)} do backlog` : undefined} />
        <StatCard value={t.installed} label="Instalados" note="prontos pra jogar" tone="info" />
        <StatCard value={t.finished} label="Terminados" tone="ok" />
        <StatCard value={t.abandoned} label="Abandonados" note="fora da conta de horas" tone="bad" />
        <StatCard
          value={s.not_in_backlog}
          label={<Link href="/jogos?backlog=false">Fora do backlog</Link>}
          note={`de ${s.collection} ${s.collection === 1 ? "item" : "itens"} da coleção`}
        />
      </div>

      {next.data?.length ? (
        <Card
          title="Próximos da fila"
          note="instalados e ainda não terminados, os mais curtos primeiro"
          actions={
            <ButtonLink href="/backlog?installed=true&finished=false&abandoned=false" variant="ghost" size="sm">
              Ver todos
            </ButtonLink>
          }
        >
          <div className="dash-next">
            {dedupe(next.data)
              .slice(0, 6)
              .map((g) => (
                <Link key={g.id} href={`/jogos/${g.id}`}>
                  <KeyCard title={g.igdb_name ?? g.title} cover={g.igdb_cover_url ?? g.cover_url} platform={g.platforms[0]} />
                  <span className="dash-next-title">{g.igdb_name ?? g.title}</span>
                  <span className="dash-next-sub">
                    {g.platforms.join(", ")} · {fmtHours(g.hours_to_beat)}
                  </span>
                </Link>
              ))}
          </div>
        </Card>
      ) : null}

      <div className="dash-cols">
        <StatTable
          title="Por plataforma"
          note="Só licença. Jogos de mais de um console contam em cada um."
          rows={s.by_platform}
          dot
          link={(r) => `/backlog?platform=${encodeURIComponent(r.label)}&modality=Licença`}
        />
        <Subscriptions subs={subs.data ?? []} />
      </div>
      <div className="dash-cols">
        <StatTable title="Por tipo de licença" rows={s.by_modality} link={(r) => `/backlog?modality=${encodeURIComponent(r.label)}`} />
        <StatTable title="Por conta" note="Só licença." rows={s.by_account} link={(r) => `/backlog?account=${encodeURIComponent(r.label)}&modality=Licença`} />
      </div>
      <p className="dash-note">Free to play e demos ficam de fora das contas por plataforma e conta. Abandonados não contam em “Faltam” nem nas horas.</p>
    </div>
  );
}

// o mesmo jogo do IGDB em dois consoles aparece uma vez só
function dedupe(games: Game[]) {
  const seen = new Set<string>();
  return games.filter((g) => {
    const k = g.igdb_id != null ? `i${g.igdb_id}` : `g${g.id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function StatTable({ title, note, rows, link, dot }: { title: string; note?: string; rows: StatRow[]; link: (r: StatRow) => string; dot?: boolean }) {
  return (
    <Card title={title} note={note}>
      <div className="card-table">
        <table className="table">
          <thead>
            <tr>
              <th></th>
              <th className="num">Jogos</th>
              <th className="num">Faltam</th>
              <th className="num">Horas</th>
              <th style={{ width: "28%" }}>Terminados</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td className="nowrap">
                  {dot ? <span className={`plat-dot ${platformTone(r.label)}`} aria-hidden="true" /> : null}
                  <Link href={link(r)}>{r.label}</Link>
                </td>
                <td className="num">{r.games}</td>
                <td className="num">{r.remaining}</td>
                <td className="num">{fmtHours(r.hours_remaining)}</td>
                <td>
                  <div className="stat-bar" title={`${r.finished} terminados, ${r.abandoned} abandonados`}>
                    <div style={{ width: `${r.games ? (r.finished / r.games) * 100 : 0}%` }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Subscriptions({ subs }: { subs: Subscription[] }) {
  return (
    <Card
      title="Assinaturas"
      actions={
        <ButtonLink href="/assinaturas" variant="ghost" size="sm">
          Ver todas
        </ButtonLink>
      }
    >
      {subs.length === 0 ? <p className="muted">Nenhuma assinatura cadastrada.</p> : null}
      <ul className="sub-list">
        {subs.map((sub) => {
          const d = daysUntil(sub.expires_at);
          const tone = d == null ? "neutral" : d < 0 ? "bad" : d < 30 ? "warn" : "ok";
          const label = d == null ? "sem data" : d < 0 ? `venceu há ${-d} ${d === -1 ? "dia" : "dias"}` : d === 0 ? "vence hoje" : `vence em ${d} ${d === 1 ? "dia" : "dias"}`;
          return (
            <li key={sub.id}>
              <div className="sub-main">
                <Link className="sub-name" href={`/assinaturas/${sub.id}`}>
                  {sub.service}
                </Link>
                <div className="muted small">
                  {[sub.account, sub.plan, sub.expires_at ? fmtDate(sub.expires_at, false) : null, sub.auto_renew ? "renova sozinha" : null, sub.price != null ? fmtMoney(sub.price) : null]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <Pill tone={tone}>{label}</Pill>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
