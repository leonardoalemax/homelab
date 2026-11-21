"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errMsg, type BolaoData } from "@/lib/api";

export default function Vencedores() {
  const [data, setData] = useState<BolaoData | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<BolaoData>("/bolao").then(setData).catch((e) => setError(errMsg(e))), []);
  useEffect(() => {
    load();
  }, [load]);

  async function setWinner(catId: number, value: string) {
    setError("");
    try {
      await api(`/admin/categories/${catId}/winner`, { method: "PUT", body: { nomineeId: value ? Number(value) : null } });
      load();
    } catch (e) {
      setError(errMsg(e));
    }
  }

  async function setLock(locked: boolean) {
    await api("/admin/bolao/lock", { method: "PUT", body: { locked } }).catch((e) => setError(errMsg(e)));
    load();
  }

  if (!data) return <p className="muted">{error || "Carregando…"}</p>;
  const decided = data.categories.filter((c) => c.winnerId !== null).length;

  return (
    <>
      <div className="card row">
        <div className="grow">
          <h2 style={{ margin: 0 }}>Votações {data.locked ? "encerradas 🔒" : "abertas"}</h2>
          <span className="muted">
            {decided > 0
              ? "Encerradas automaticamente: os palpites travam assim que o primeiro vencedor é definido."
              : "Elas fecham sozinhas assim que você definir o primeiro vencedor (ou você pode encerrar antes)."}{" "}
            {decided}/{data.categories.length} vencedores definidos.
          </span>
        </div>
        <button
          className={data.locked ? "ghost" : ""}
          disabled={data.locked && decided > 0}
          title={data.locked && decided > 0 ? "Limpe todos os vencedores para poder reabrir" : undefined}
          onClick={() => setLock(!data.locked)}
        >
          {data.locked ? "Reabrir votações" : "Encerrar votações"}
        </button>
      </div>
      {error && <div className="msg err">{error}</div>}
      {data.categories.map((c) => (
        <div key={c.id} className="card row">
          <div className="grow"><b>{c.name}</b></div>
          <div style={{ minWidth: 260, flex: 1 }}>
            <select value={c.winnerId ?? ""} onChange={(e) => setWinner(c.id, e.target.value)} aria-label={`Vencedor: ${c.name}`}>
              <option value="">— sem vencedor —</option>
              {c.nominees.map((n) => (
                <option key={n.id} value={n.id}>{n.name}</option>
              ))}
            </select>
          </div>
        </div>
      ))}
    </>
  );
}
