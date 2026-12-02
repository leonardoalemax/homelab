"use client";

import { Fragment, useEffect, useState } from "react";
import BingoGrid from "@/components/BingoGrid";
import { api, errMsg, type BingoItem, type User } from "@/lib/api";
import { lineLabel } from "@/lib/bingo";

type Entry = {
  username: string;
  bolaoPoints: number;
  bolaoPosition: number;
  heartHits: number;
  predictHits: number;
  picks: number;
};
// cartela ativa que fechou pelo menos um bingo
type ResultCard = {
  code: string;
  username: string;
  bingos: number;
  full: boolean;
  marked: number;
  lines: string[];
  items: BingoItem[];
  at: string;
};
type HeartNominee = { name: string; votes: number; leader: boolean; winner: boolean };
type HeartCategory = { name: string; votes: number; decided: boolean; nominees: HeartNominee[] };
type Results = {
  hearts: HeartCategory[];
  trophies: HeartCategory[];
  bolao: { decided: number; total: number; maxPoints: number };
  bingo: { events: number; happened: number; cardItems: number };
  entries: Entry[];
  bingoCards: ResultCard[];
};

type Tab = "bolao" | "bingo" | "coracao" | "trofeu";

export default function Resultados() {
  const [data, setData] = useState<Results | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("bolao");
  const [shown, setShown] = useState<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<Results>("/results")
        .then((d) => alive && setData(d))
        .catch((e) => alive && setError(errMsg(e)));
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

  const toggle = (code: string) =>
    setShown((prev) => {
      const n = new Set(prev);
      if (n.has(code)) n.delete(code);
      else n.add(code);
      return n;
    });

  const players = [...data.entries].sort(
    (a, b) => a.bolaoPosition - b.bolaoPosition || a.username.localeCompare(b.username),
  );
  const cards = data.bingoCards ?? [];

  return (
    <>
      <h1>Resultados</h1>

      <div className="tabs" role="tablist" aria-label="Resultados">
        <button type="button" role="tab" aria-selected={tab === "bolao"} className={tab === "bolao" ? "on" : ""} onClick={() => setTab("bolao")}>
          Bolão
        </button>
        <button type="button" role="tab" aria-selected={tab === "bingo"} className={tab === "bingo" ? "on" : ""} onClick={() => setTab("bingo")}>
          Bingo
        </button>
        <button type="button" role="tab" aria-selected={tab === "coracao"} className={tab === "coracao" ? "on" : ""} onClick={() => setTab("coracao")}>
          ❤️ Coração
        </button>
        <button type="button" role="tab" aria-selected={tab === "trofeu"} className={tab === "trofeu" ? "on" : ""} onClick={() => setTab("trofeu")}>
          🏆 Troféu
        </button>
      </div>

      {tab === "bolao" ? (
        <p className="muted">
          {data.bolao.decided} de {data.bolao.total} categorias com resultado
        </p>
      ) : tab === "coracao" ? (
        <p className="muted">
          Quem está na frente no voto do coração em cada categoria, entre {players.length} participante
          {players.length === 1 ? "" : "s"}
        </p>
      ) : tab === "trofeu" ? (
        <p className="muted">
          Quem os participantes acham que vai ganhar em cada categoria, entre {players.length} participante
          {players.length === 1 ? "" : "s"}
        </p>
      ) : (
        <p className="muted">
          {cards.length} cartela{cards.length === 1 ? "" : "s"} com bingo · {data.bingo.happened} de {data.bingo.events} eventos
          aconteceram
        </p>
      )}

      {(tab === "coracao" || tab === "trofeu") && (
        <VoteGrid
          cats={(tab === "coracao" ? data.hearts : data.trophies) ?? []}
          icon={tab === "coracao" ? "❤️" : "🏆"}
          winnerBadge={tab === "coracao" ? "🏆 venceu" : "👑 venceu"}
        />
      )}

      <div className="card scroll" style={tab === "coracao" || tab === "trofeu" ? { display: "none" } : undefined}>
        {tab === "bolao" ? (
          players.length === 0 ? (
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
                {players.map((e) => (
                  <tr key={e.username} className={e.username === me ? "me" : ""}>
                    <td className={`pos ${e.bolaoPosition <= 3 ? `p${e.bolaoPosition}` : ""}`}>{e.bolaoPosition}º</td>
                    <td>
                      <b>{e.username}</b>
                      <span className="muted"> · {e.picks} palpites</span>
                    </td>
                    <td className="num">{e.heartHits}</td>
                    <td className="num">{e.predictHits}</td>
                    <td className="num"><b>{e.bolaoPoints}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : cards.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Ninguém fez bingo ainda.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Cartela</th>
                <th>Usuário</th>
                <th className="num">Bingos</th>
                <th className="num">Marcados</th>
                <th className="num">Quando</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {cards.map((c) => (
                <Fragment key={c.code}>
                  <tr className={c.username === me ? "me" : ""}>
                    <td><span className="uuid">#{c.code}</span></td>
                    <td><b>{c.username}</b></td>
                    <td className="num">
                      {c.bingos}
                      {c.full && <span title="cartela cheia"> 🏆</span>}
                    </td>
                    <td className="num">{c.marked}/{data.bingo.cardItems}</td>
                    <td className="num muted">{new Date(c.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>
                      <button className="ghost small" aria-expanded={shown.has(c.code)} onClick={() => toggle(c.code)}>
                        {shown.has(c.code) ? "ocultar" : "ver cartela"}
                      </button>
                    </td>
                  </tr>
                  {shown.has(c.code) && (
                    <tr className="invite-row">
                      <td colSpan={6}>
                        <div style={{ maxWidth: 760 }}>
                          <p style={{ margin: "0 0 .5rem" }} className="muted">
                            🎉 {c.lines.map((l) => lineLabel(l)).join(", ")}
                          </p>
                          <BingoGrid items={c.items} lines={c.lines} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <p className="muted" style={{ fontSize: ".85rem" }}>
        {tab === "bolao" ? (
          <>
            ❤️ vale 1 ponto e 🏆 vale 2 por acerto, e o Game of the Year vale o dobro (máximo de {data.bolao.maxPoints} pontos).
            Desempate: mais acertos de quem vai ganhar.
          </>
        ) : tab === "coracao" ? (
          <>
            Cada participante tem 1 voto do coração por categoria. O ❤️ marca quem está na frente (empates dividem), e 🏆 mostra o
            vencedor real quando o organizador o define. A lista mostra só as contagens, não quem votou em quem.
          </>
        ) : tab === "trofeu" ? (
          <>
            Cada participante tem 1 palpite de “vai ganhar” por categoria. O 🏆 marca quem está na frente (empates dividem), e 👑
            mostra o vencedor real quando o organizador o define. A lista mostra só as contagens, não quem votou em quem.
          </>
        ) : (
          <>
            Só aparecem as cartelas que fecharam bingo (uma linha ou coluna completa; diagonais não contam), na ordem em que os
            bingos aconteceram.
          </>
        )}{" "}
        Atualiza sozinho a cada 30 segundos.
      </p>
    </>
  );
}

// Cartões por categoria com barras de votos; o líder (empates dividem) fica em destaque.
function VoteGrid({ cats, icon, winnerBadge }: { cats: HeartCategory[]; icon: string; winnerBadge: string }) {
  return (
    <div className="hearts">
      {cats.map((c) => {
        const max = Math.max(0, ...c.nominees.map((n) => n.votes));
        return (
          <section key={c.name} className="card heart-cat">
            <div className="cat-head">
              <h2>{c.name}</h2>
              <span className="muted small-note">
                {c.votes} voto{c.votes === 1 ? "" : "s"}
              </span>
            </div>
            {c.nominees.map((n) => (
              <div key={n.name} className={`heart-row ${n.leader ? "lead" : ""}`}>
                <div className="heart-name">
                  {n.leader && <span title="na frente">{icon} </span>}
                  {n.name}
                  {n.winner && <span className="badge done" style={{ marginLeft: ".4rem" }}>{winnerBadge}</span>}
                </div>
                <div className="heart-bar" aria-hidden>
                  <span style={{ width: max > 0 ? `${(n.votes / max) * 100}%` : "0%" }} />
                </div>
                <div className="heart-count">{n.votes}</div>
              </div>
            ))}
          </section>
        );
      })}
      {cats.length === 0 && <p className="muted">Nenhuma categoria cadastrada.</p>}
    </div>
  );
}
