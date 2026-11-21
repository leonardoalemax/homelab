"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "@/lib/api";

type Alert = {
  id: number;
  cardId: number;
  cardCode: string;
  line: string;
  event: string;
  notified: boolean;
  createdAt: string;
  name: string;
  username: string;
};

export default function Bingos() {
  const [rows, setRows] = useState<Alert[]>([]);
  const [error, setError] = useState("");
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Alert[]>("/admin/bingo/alerts").then(setRows).catch((e) => setError(errMsg(e))), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  async function sendTest() {
    setBusy(true);
    setTest(null);
    try {
      const r = await api<{ ok: boolean; error?: string; configured: boolean }>("/admin/bingo/notify-test", { method: "POST", body: {} });
      setTest(
        r.ok
          ? { ok: true, text: "Aviso de teste enviado! Confira se chegou no seu destino." }
          : { ok: false, text: r.configured ? `Falhou: ${r.error}` : "Nenhum destino configurado. Defina TGA_NOTIFY_URL no .env do servidor." },
      );
    } catch (err) {
      setTest({ ok: false, text: errMsg(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="card row">
        <div className="grow">
          <h2 style={{ margin: 0 }}>Avisos de bingo</h2>
          <span className="muted">Cada vez que uma cartela ativa fecha uma linha, coluna, diagonal ou fica cheia, você é avisado.</span>
        </div>
        <button className="ghost" onClick={sendTest} disabled={busy}>{busy ? "Enviando…" : "enviar aviso de teste"}</button>
      </div>
      {test && <div className={`msg ${test.ok ? "ok" : "err"}`}>{test.text}</div>}
      {error && <div className="msg err">{error}</div>}

      <div className="card scroll">
        <table className="table">
          <thead>
            <tr><th>Quando</th><th>Quem</th><th>Bingo</th><th>Último evento</th><th>Aviso</th></tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td className="muted">{new Date(a.createdAt).toLocaleString("pt-BR")}</td>
                <td><b>{a.name}</b> <span className="muted">· cartela <span className="uuid">#{a.cardCode}</span></span></td>
                <td>🎉 {a.line}</td>
                <td>{a.event || <span className="muted">—</span>}</td>
                <td>{a.notified ? <span className="badge done">enviado</span> : <span className="badge">não enviado</span>}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="muted">Ainda ninguém fez bingo.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
