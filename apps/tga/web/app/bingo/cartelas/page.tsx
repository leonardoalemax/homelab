"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import BingoGrid, { FreeCell } from "@/components/BingoGrid";
import PrintCardButton from "@/components/PrintCard";
import { FREE_POS } from "@/lib/bingo";
import { PaymentNotice } from "@/components/PaymentNotice";
import { EVENT_NAME, PAYEE } from "@/lib/payment";
import { api, ApiError, errMsg, type BingoCard, type MyBingo } from "@/lib/api";
import { bingoLines, lineLabel } from "@/lib/bingo";

export default function Cartelas() {
  const [data, setData] = useState<MyBingo | null>(null);
  const [authed, setAuthed] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<MyBingo>("/bingo/cards"));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setAuthed(false);
      else setError(errMsg(err));
    }
  }, []);

  // As marcações vêm do painel do organizador: atualiza sozinho a cada 10 segundos.
  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  async function request() {
    const ok = confirm(
      "Solicitar uma nova cartela?\n\n" +
        `⚠️ Ela será gerada agora, mas só será LIBERADA depois que você pagar ao ${PAYEE} e ele confirmar o pagamento. ` +
        "Até lá o conteúdo fica escondido e ela não concorre.\n\n" +
        `🎮 ${EVENT_NAME}.\n\n` +
        "Tem certeza que quer solicitar?",
    );
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      await api("/bingo/cards", { method: "POST", body: {} });
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: number, code: string) {
    if (!confirm(`Cancelar a cartela #${code}?`)) return;
    setError("");
    try {
      await api(`/bingo/cards/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  if (!authed) {
    return (
      <div className="card" style={{ textAlign: "center" }}>
        <h1>Bingo</h1>
        <p className="muted">Entre com seu código para ver e pedir suas cartelas.</p>
        <Link href="/entrar" className="btn">Entrar</Link>
      </div>
    );
  }
  if (!data) return <p className="muted">{error || "Carregando…"}</p>;

  // aba selecionada (se sumiu, cai na primeira ativa ou na primeira cartela)
  const current = data.cards.find((c) => c.id === sel) ?? data.cards.find((c) => c.status === "ativa") ?? data.cards[0];
  const pending = data.cards.filter((c) => c.status === "pendente");
  const active = data.cards.filter((c) => c.status === "ativa");

  return (
    <>
      <div className="row" style={{ marginBottom: ".5rem" }}>
        <div className="grow">
          <h1 style={{ margin: 0 }}>Minhas cartelas</h1>
          <span className="muted">
            {active.length} ativa{active.length === 1 ? "" : "s"}
            {pending.length > 0 && ` · ${pending.length} aguardando pagamento`}
          </span>
        </div>
        <button onClick={request} disabled={busy || !data.canRequest}>
          {busy ? "Pedindo…" : "Solicitar cartela"}
        </button>
      </div>

      {(active.length === 0 || pending.length > 0) && <PaymentNotice what="bingo" paymentInfo={data.paymentInfo} />}
      {!data.canRequest && data.reason && <div className="msg warn">{data.reason}</div>}
      {error && <div className="msg err">{error}</div>}

      {pending.length > 0 && (
        <div className="card">
          <h2>Como ativar suas cartelas</h2>
          <p style={{ marginTop: 0 }}>
            Sua cartela já foi gerada, mas só vale depois que você <b>pagar ao {PAYEE}</b> e ele <b>confirmar o
            pagamento</b>. O conteúdo aparece aqui assim que ela for ativada.
          </p>
          <p className="muted" style={{ marginBottom: 0 }}>Peça ao {PAYEE} para liberar a cartela.</p>
        </div>
      )}

      {data.cards.length === 0 && (
        <div className="card muted">
          Você ainda não tem cartelas. Clique em <b>Solicitar cartela</b> para pedir a sua.
        </div>
      )}

      {data.cards.length > 0 && (
        <>
          <div className="tabs" role="tablist" aria-label="Minhas cartelas">
            {data.cards.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={current.id === c.id}
                className={current.id === c.id ? "on" : ""}
                onClick={() => setSel(c.id)}
              >
                <span className="uuid">#{c.code.slice(0, 8)}</span>
                {c.status === "pendente" ? " ⏳" : bingoLines(c.lines).length > 0 ? " 🎉" : ""}
              </button>
            ))}
          </div>
          <CardView key={current.id} card={current} onCancel={cancel} />
        </>
      )}
    </>
  );
}

function CardView({ card, onCancel }: { card: BingoCard; onCancel: (id: number, code: string) => void }) {
  const bingos = bingoLines(card.lines);
  const full = card.lines.includes("full");

  if (card.status === "pendente") {
    return (
      <section className="card pending-card">
        <div className="cat-head">
          <h2>Cartela <span className="uuid">#{card.code}</span></h2>
          <span className="badge">aguardando pagamento</span>
        </div>
        <div className="bingo-grid locked" aria-hidden>
          {Array.from({ length: 25 }, (_, i) =>
            i === FREE_POS ? (
              <div key={i} className="cell free"><FreeCell /></div>
            ) : (
              <div key={i} className="cell">?</div>
            ),
          )}
        </div>
        <p className="muted">
          Gerada em {new Date(card.createdAt).toLocaleString("pt-BR")}. O conteúdo é revelado quando o pagamento for confirmado.
        </p>
        <button className="danger" onClick={() => onCancel(card.id, card.code)}>Cancelar cartela</button>
      </section>
    );
  }

  return (
    <section className={`card ${bingos.length > 0 ? "has-bingo" : ""}`}>
      <div className="cat-head">
        <h2>Cartela <span className="uuid">#{card.code}</span></h2>
        <span style={{ display: "flex", gap: ".5rem", alignItems: "center" }}>
          <PrintCardButton card={card} />
          <span className="badge done">ativa</span>
        </span>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        {card.marked} de 24 marcados (+ coringa)
        {full && " · 🏆 CARTELA CHEIA!"}
      </p>
      {bingos.length > 0 && (
        <div className="msg ok">
          🎉 <b>BINGO!</b> {bingos.map(lineLabel).join(", ")}
        </div>
      )}
      <BingoGrid items={card.items} lines={card.lines} />
    </section>
  );
}
