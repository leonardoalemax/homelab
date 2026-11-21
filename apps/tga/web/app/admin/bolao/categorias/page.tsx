"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errMsg, type BolaoData } from "@/lib/api";

export default function Categorias() {
  const [data, setData] = useState<BolaoData | null>(null);
  const [newCat, setNewCat] = useState("");
  const [newNominee, setNewNominee] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const load = useCallback(() => api<BolaoData>("/bolao").then(setData).catch((e) => setError(errMsg(e))), []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
      load();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  if (!data) return <p className="muted">{error || "Carregando…"}</p>;

  return (
    <>
      <p className="muted">
        As categorias e indicados do TGA 2026 já vieram carregados. Use esta aba só para corrigir algo. Remover um
        indicado apaga os palpites dele.
      </p>
      {error && <div className="msg err">{error}</div>}
      <form
        className="card row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!newCat.trim()) return;
          run(async () => {
            await api("/admin/categories", { method: "POST", body: { name: newCat } });
            setNewCat("");
          });
        }}
      >
        <div className="grow"><input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="Nova categoria" /></div>
        <button type="submit">Adicionar categoria</button>
      </form>

      {data.categories.map((c) => (
        <details key={c.id} className="card">
          <summary>
            <b>{c.name}</b> <span className="muted">· {c.nominees.length} indicados</span>
            {c.weight > 1 && <span className="badge gold"> vale ×{c.weight}</span>}
          </summary>
          <div style={{ marginTop: ".75rem" }}>
            <div className="row" style={{ marginBottom: ".75rem" }}>
              <label htmlFor={`w-${c.id}`} style={{ margin: 0 }}>Peso da categoria</label>
              <select
                id={`w-${c.id}`}
                value={c.weight}
                style={{ width: "auto" }}
                onChange={(e) => run(() => api(`/admin/categories/${c.id}/weight`, { method: "PUT", body: { weight: Number(e.target.value) } }))}
              >
                {[1, 2, 3, 4, 5].map((w) => (
                  <option key={w} value={w}>{w === 1 ? "×1 (normal)" : `×${w}`}</option>
                ))}
              </select>
              <span className="muted">multiplica os pontos de quem acertar</span>
            </div>
            {c.nominees.map((n) => (
              <div key={n.id} className="nominee">
                <span className="name">{n.name}</span>
                <button className="danger small" onClick={() => run(() => api(`/admin/nominees/${n.id}`, { method: "DELETE" }))}>remover</button>
              </div>
            ))}
            <form
              className="row"
              style={{ marginTop: ".75rem" }}
              onSubmit={(e) => {
                e.preventDefault();
                const name = (newNominee[c.id] ?? "").trim();
                if (!name) return;
                run(async () => {
                  await api(`/admin/categories/${c.id}/nominees`, { method: "POST", body: { name } });
                  setNewNominee({ ...newNominee, [c.id]: "" });
                });
              }}
            >
              <div className="grow">
                <input value={newNominee[c.id] ?? ""} onChange={(e) => setNewNominee({ ...newNominee, [c.id]: e.target.value })} placeholder="Novo indicado" />
              </div>
              <button type="submit" className="ghost">Adicionar</button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  if (window.confirm(`Excluir a categoria "${c.name}" e todos os palpites dela?`)) {
                    run(() => api(`/admin/categories/${c.id}`, { method: "DELETE" }));
                  }
                }}
              >
                Excluir categoria
              </button>
            </form>
          </div>
        </details>
      ))}
    </>
  );
}
