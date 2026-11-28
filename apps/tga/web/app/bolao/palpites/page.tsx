"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PaymentNotice } from "@/components/PaymentNotice";
import { api, ApiError, type BolaoData, type Category, type Pick } from "@/lib/api";

export default function Bolao() {
  const [data, setData] = useState<BolaoData | null>(null);
  const [authed, setAuthed] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await api<BolaoData>("/bolao"));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setAuthed(false);
      else setError(err instanceof Error ? err.message : "Falha ao carregar");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save(cat: Category, next: Pick) {
    if (!data) return;
    const prev = data;
    // otimista: atualiza na hora e desfaz se o servidor recusar
    setData({
      ...data,
      categories: data.categories.map((c) => (c.id === cat.id ? { ...c, pick: next } : c)),
    });
    setError("");
    try {
      await api(`/bolao/picks/${cat.id}`, { method: "PUT", body: next });
    } catch (err) {
      setData(prev);
      setError(err instanceof Error ? err.message : "Não foi possível salvar");
      if (err instanceof ApiError && err.status === 423) load();
    }
  }

  if (!authed) {
    return (
      <div className="card" style={{ textAlign: "center" }}>
        <h1>Bolão</h1>
        <p className="muted">Entre na sua conta para fazer seus palpites.</p>
        <Link href="/entrar" className="btn">
          Entrar
        </Link>
      </div>
    );
  }
  if (!data) return <p className="muted">{error || "Carregando…"}</p>;

  const filled = data.categories.filter((c) => c.pick.heartId && c.pick.predictId).length;
  const total = data.categories.length;

  return (
    <>
      <h1>Seus palpites</h1>
      <div className="legend">
        <span>❤️ Do coração: 1 ponto se ganhar</span>
        <span>🏆 Vai ganhar: 2 pontos se acertar</span>
        <Link href="/bolao/regras" className="lnk">Ver regras completas</Link>
      </div>
      <div className="progress" title={`${filled}/${total} categorias completas`}>
        <div style={{ width: `${total ? (filled / total) * 100 : 0}%` }} />
      </div>
      <p className="muted" style={{ marginTop: "-.5rem" }}>
        {filled} de {total} categorias completas
      </p>

      {!data.active && (
        <>
          <div className="msg warn">
            <b>Seu bolão ainda não foi ativado.</b> Assim que o HorisOs confirmar o pagamento, você libera os palpites e
            passa a aparecer no ranking.
          </div>
          <PaymentNotice what="bolão" />
        </>
      )}
      {data.locked && <div className="msg warn">As votações estão encerradas (elas fecham assim que o primeiro resultado é registrado). Seus palpites não podem mais ser alterados.</div>}
      {error && <div className="msg err">{error}</div>}

      {data.categories.map((cat) => (
        <CategoryCard key={cat.id} cat={cat} locked={data.locked || !data.active} onChange={(p) => save(cat, p)} />
      ))}
    </>
  );
}

function CategoryCard({ cat, locked, onChange }: { cat: Category; locked: boolean; onChange: (p: Pick) => void }) {
  const decided = cat.winnerId !== null;
  const toggle = (kind: keyof Pick, id: number) =>
    onChange({ ...cat.pick, [kind]: cat.pick[kind] === id ? null : id });

  return (
    <section className="card">
      <div className="cat-head">
        <h2>
          {cat.name}
          {cat.weight > 1 && <span className="badge gold" title={`Pontos multiplicados por ${cat.weight}`}> vale ×{cat.weight}</span>}
        </h2>
        <span className={`badge ${decided ? "done" : ""}`}>{decided ? "resultado definido" : "em aberto"}</span>
      </div>
      {cat.nominees.map((n) => {
        const isWinner = cat.winnerId === n.id;
        const heart = cat.pick.heartId === n.id;
        const predict = cat.pick.predictId === n.id;
        return (
          <div key={n.id} className={`nominee ${isWinner ? "winner" : ""}`}>
            <span className="name">
              {n.name} {isWinner && <span aria-label="vencedor">👑</span>}
            </span>
            {isWinner && heart && <span className="trophy-hit">+1</span>}
            {isWinner && predict && <span className="trophy-hit">+2</span>}
            <button
              type="button"
              className={`pickbtn heart ${heart ? "on" : ""}`}
              disabled={locked}
              aria-pressed={heart}
              aria-label={`Do coração: ${n.name}`}
              title="Do coração"
              onClick={() => toggle("heartId", n.id)}
            >
              ❤
            </button>
            <button
              type="button"
              className={`pickbtn predict ${predict ? "on" : ""}`}
              disabled={locked}
              aria-pressed={predict}
              aria-label={`Vai ganhar: ${n.name}`}
              title="Vai ganhar"
              onClick={() => toggle("predictId", n.id)}
            >
              🏆
            </button>
          </div>
        );
      })}
    </section>
  );
}
