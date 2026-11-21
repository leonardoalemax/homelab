"use client";

import { useEffect, useState } from "react";
import { api, errMsg } from "@/lib/api";

type Settings = {
  requestsOpen: boolean;
  effectiveOpen: boolean;
  reason: string;
  started: boolean;
  paymentInfo: string;
  events: number;
  cardSize: number;
  pendingLimit: number;
  notifyConfigured: boolean;
};

export default function BingoConfig() {
  const [s, setS] = useState<Settings | null>(null);
  const [open, setOpen] = useState(true);
  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => {
    api<Settings>("/admin/bingo/settings")
      .then((r) => {
        setS(r);
        setOpen(r.requestsOpen);
        setInfo(r.paymentInfo);
      })
      .catch((e) => setError(errMsg(e)));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setOk("");
    try {
      await api("/admin/bingo/settings", { method: "PUT", body: { requestsOpen: open, paymentInfo: info } });
      setOk("Configurações salvas.");
      setS(await api<Settings>("/admin/bingo/settings"));
    } catch (err) {
      setError(errMsg(err));
    }
  }

  if (!s) return <p className="muted">{error || "Carregando…"}</p>;

  return (
    <>
      <form className="card" onSubmit={save}>
        <h2>Solicitações de cartela</h2>
        <label className="check" style={{ margin: 0 }}>
          <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> aceitar pedidos de cartela dos usuários
        </label>
        <p className="muted" style={{ marginBottom: 0 }}>
          Mesmo ligado, os pedidos <b>fecham sozinhos assim que o primeiro evento for marcado como acontecido</b>.{" "}
          {s.effectiveOpen ? "Agora: abertos." : `Agora: fechados. ${s.reason}`}
        </p>

        <label htmlFor="pay" style={{ marginTop: "1rem" }}>Como pagar (aparece para quem pede cartela)</label>
        <textarea
          id="pay"
          rows={5}
          value={info}
          onChange={(e) => setInfo(e.target.value)}
          maxLength={1000}
          placeholder={"PIX: seu-pix@exemplo.com\nValor: R$ 10 por cartela\nDepois de pagar, avise no grupo que eu ativo."}
        />
        {error && <div className="msg err">{error}</div>}
        {ok && <div className="msg ok">{ok}</div>}
        <button type="submit" style={{ marginTop: ".75rem" }}>Salvar</button>
      </form>

      <div className="card">
        <h2>Situação</h2>
        <ul className="plain" style={{ margin: 0 }}>
          <li>{s.events} eventos cadastrados (mínimo {s.cardSize} para gerar cartelas){s.events < s.cardSize && " ⚠️"}</li>
          <li>Cada pessoa pode ter até {s.pendingLimit} cartelas aguardando pagamento ao mesmo tempo.</li>
          <li>O bingo {s.started ? "já começou (há eventos marcados)" : "ainda não começou"}.</li>
          <li>
            Aviso de bingo: {s.notifyConfigured ? "✅ destino configurado" : "⚠️ sem destino. Defina TGA_NOTIFY_URL no .env do servidor"}
            {" "}(use a aba <b>Bingos</b> para mandar um teste).
          </li>
        </ul>
      </div>
    </>
  );
}
