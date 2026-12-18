"use client";

import Link from "next/link";
import { daysUntil, fmtDate, fmtHours, fmtMoney, type StatRow, type Stats, type Subscription } from "@/lib/api";
import { useFetch } from "@/lib/hooks";

export default function Dashboard() {
  const stats = useFetch<Stats>("stats");
  const subs = useFetch<Subscription[]>("subscriptions");

  if (stats.error) return <p className="error">{stats.error}</p>;
  const s = stats.data;
  if (!s) return <p className="muted">Carregando…</p>;

  return (
    <>
      <h1>Dashboard do backlog</h1>

      <section className="cards">
        <Card label="Total de jogos (só licença)" value={s.total.games} />
        <Card label="Terminados" value={s.total.finished} />
        <Card label="Abandonados" value={s.total.abandoned} />
        <Card label="Faltam terminar" value={s.total.remaining} />
        <Card label="% terminados" value={`${s.finished_pct.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`} />
        <Card label="Horas pra terminar os que faltam" value={fmtHours(s.total.hours_remaining)} />
        <Card label="Jogos que faltam sem tempo informado" value={s.total.remaining_without_hours} />
      </section>
      <p className="muted small">
        Contas só com os jogos do backlog; itens da coleção ligados ao mesmo jogo do IGDB contam como um jogo só.
        {s.not_in_backlog ? (
          <>
            {" "}
            {s.not_in_backlog} de {s.collection} {s.collection === 1 ? "jogo" : "jogos"} da coleção {s.not_in_backlog === 1 ? "está" : "estão"} fora dele ·{" "}
            <Link href="/jogos?backlog=false">ver na coleção</Link>
          </>
        ) : null}
      </p>

      <StatTable
        title="Por plataforma (só licença)"
        note="Jogos que rodam em mais de um console contam em cada um deles. Free to play e demos ficam de fora. Abandonados não contam em “Faltam” nem nas horas."
        rows={s.by_platform}
        link={(r) => `/backlog?platform=${encodeURIComponent(r.label)}&modality=Licença`}
      />
      <StatTable title="Por tipo de licença" rows={s.by_modality} link={(r) => `/backlog?modality=${encodeURIComponent(r.label)}`} />
      <StatTable title="Por conta (só licença)" rows={s.by_account} link={(r) => `/backlog?account=${encodeURIComponent(r.label)}&modality=Licença`} />

      <h2>Assinaturas</h2>
      <table className="table">
        <thead>
          <tr>
            <th>Serviço</th>
            <th>Conta</th>
            <th>Vence em</th>
            <th className="num">Dias</th>
            <th>Renova?</th>
            <th className="num">Valor</th>
          </tr>
        </thead>
        <tbody>
          {(subs.data ?? []).map((sub) => {
            const d = daysUntil(sub.expires_at);
            return (
              <tr key={sub.id}>
                <td>
                  <Link href={`/assinaturas/${sub.id}`}>{sub.service}</Link>
                </td>
                <td>{sub.account}</td>
                <td>{fmtDate(sub.expires_at)}</td>
                <td className={`num ${d != null && d < 0 ? "bad" : d != null && d < 30 ? "warn" : ""}`}>{d ?? "—"}</td>
                <td>{sub.auto_renew ? "Sim" : "Não"}</td>
                <td className="num">{fmtMoney(sub.price)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function Card({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="card">
      <div className="card-value">{value}</div>
      <div className="card-label">{label}</div>
    </div>
  );
}

function StatTable({ title, note, rows, link }: { title: string; note?: string; rows: StatRow[]; link: (r: StatRow) => string }) {
  return (
    <>
      <h2>{title}</h2>
      <table className="table">
        <thead>
          <tr>
            <th></th>
            <th className="num">Jogos</th>
            <th className="num">Terminados</th>
            <th className="num">Abandonados</th>
            <th className="num">Faltam</th>
            <th className="num">Horas pra terminar</th>
            <th className="progress-col">Progresso</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>
                <Link href={link(r)}>{r.label}</Link>
              </td>
              <td className="num">{r.games}</td>
              <td className="num">{r.finished}</td>
              <td className="num">{r.abandoned}</td>
              <td className="num">{r.remaining}</td>
              <td className="num">{fmtHours(r.hours_remaining)}</td>
              <td className="progress-col">
                <div className="progress">
                  <div style={{ width: `${r.games ? (r.finished / r.games) * 100 : 0}%` }} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {note ? <p className="muted small">{note}</p> : null}
    </>
  );
}
