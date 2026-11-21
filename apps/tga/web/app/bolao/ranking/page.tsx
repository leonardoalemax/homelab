"use client";

import { useEffect, useState } from "react";
import { api, type RankingData, type User } from "@/lib/api";

export default function Ranking() {
  const [data, setData] = useState<RankingData | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<RankingData>("/ranking")
        .then((d) => alive && setData(d))
        .catch((e) => alive && setError(e instanceof Error ? e.message : "Falha ao carregar"));
    load();
    api<User>("/me")
      .then((u) => alive && setMe(u.username))
      .catch(() => {});
    const t = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  if (!data) return <p className="muted">{error || "Carregando…"}</p>;

  return (
    <>
      <h1>Ranking</h1>
      <p className="muted">
        {data.decided} de {data.total} categorias com resultado · ❤️ {data.heartPoints} ponto · 🏆 {data.predictPoints} pontos
      </p>
      <div className="card scroll">
        {data.entries.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Ninguém entrou ainda.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Jogador</th>
                <th className="num">❤️</th>
                <th className="num">🏆</th>
                <th className="num">Pontos</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e.username} className={e.username === me ? "me" : ""}>
                  <td className={`pos ${e.position <= 3 ? `p${e.position}` : ""}`}>{e.position}º</td>
                  <td>
                    {e.username}
                    <span className="muted"> · {e.picks} palpites</span>
                  </td>
                  <td className="num">{e.heartHits}</td>
                  <td className="num">{e.predictHits}</td>
                  <td className="num"><b>{e.points}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="muted" style={{ fontSize: ".85rem" }}>
        Desempate: mais acertos de quem vai ganhar. Atualiza sozinho a cada 30 segundos.
      </p>
    </>
  );
}
