"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import BingoGrid from "@/components/BingoGrid";
import PrintCardButton from "@/components/PrintCard";
import { api, errMsg, type BingoCard } from "@/lib/api";
import { bingoLines, lineLabel } from "@/lib/bingo";

type U = { id: number; name: string; username: string | null; role: string; status: string };

export default function CartelasAdmin() {
  const [cards, setCards] = useState<BingoCard[]>([]);
  const [users, setUsers] = useState<U[]>([]);
  const [filter, setFilter] = useState<"todas" | "pendente" | "ativa">("todas");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [userId, setUserId] = useState("");
  const [count, setCount] = useState(1);
  const [paid, setPaid] = useState(true);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");

  const load = useCallback(() => {
    api<BingoCard[]>("/admin/bingo/cards").then(setCards).catch((e) => setError(errMsg(e)));
    api<U[]>("/admin/users").then((u) => setUsers(u.filter((x) => x.username))).catch(() => {});
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const tell = (t: string) => {
    setFlash(t);
    setTimeout(() => setFlash(""), 4000);
  };

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setError("");
    try {
      await fn();
      if (ok) tell(ok);
      load();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  const toggleOpen = (id: number) =>
    setOpen((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const pendingCount = cards.filter((c) => c.status === "pendente").length;
  const shown = cards
    .filter((c) => filter === "todas" || c.status === filter)
    .filter((c) => {
      const t = q.trim().toLowerCase().replace(/^#/, "");
      return !t || `${c.code} ${c.name} ${c.username}`.toLowerCase().includes(t);
    })
    // pendentes primeiro: é o que precisa de ação (confirmar pagamento)
    .sort((a, b) => (a.status === b.status ? b.id - a.id : a.status === "pendente" ? -1 : 1));

  return (
    <>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          if (!userId) return;
          run(
            () => api("/admin/bingo/cards", { method: "POST", body: { userId: Number(userId), count, paid } }),
            `${count} cartela${count === 1 ? "" : "s"} criada${count === 1 ? "" : "s"}.`,
          );
        }}
      >
        <h2>Gerar cartela para alguém</h2>
        <div className="row">
          <div className="grow" style={{ minWidth: 200 }}>
            <label htmlFor="u">Pessoa</label>
            <select id="u" value={userId} onChange={(e) => setUserId(e.target.value)} required>
              <option value="">Escolha…</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name} (@{u.username})</option>
              ))}
            </select>
          </div>
          <div style={{ width: 110 }}>
            <label htmlFor="n">Quantidade</label>
            <input id="n" type="number" min={1} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} />
          </div>
          <label className="check" style={{ alignSelf: "flex-end", margin: 0 }}>
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} /> já paga (ativa)
          </label>
          <div style={{ alignSelf: "flex-end" }}>
            <button type="submit">Gerar</button>
          </div>
        </div>
      </form>

      {error && <div className="msg err">{error}</div>}
      {flash && <div className="msg ok">{flash}</div>}

      <div className="card scroll">
        <div className="row" style={{ marginBottom: ".5rem" }}>
          <h2 style={{ margin: 0 }} className="grow">
            Cartelas ({shown.length}{shown.length !== cards.length ? ` de ${cards.length}` : ""}){pendingCount > 0 && <span className="badge gold"> {pendingCount} aguardando pagamento</span>}
          </h2>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por código, nome ou @usuário"
            aria-label="Buscar cartela"
            style={{ width: 280, maxWidth: "100%" }}
          />
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} style={{ width: "auto" }} aria-label="Filtro">
            <option value="todas">Todas</option>
            <option value="pendente">Aguardando pagamento</option>
            <option value="ativa">Ativas</option>
          </select>
        </div>
        <table className="table">
          <thead>
            <tr><th>Cartela</th><th>Pessoa</th><th>Status</th><th className="num">Marcados</th><th /></tr>
          </thead>
          <tbody>
            {shown.map((c) => {
              const bingos = bingoLines(c.lines);
              return (
                <Fragment key={c.id}>
                  <tr>
                    <td><b className="uuid">#{c.code}</b></td>
                    <td>
                      {c.name} <span className="muted">@{c.username}</span>
                      {c.byAdmin && <span className="muted"> · criada por você</span>}
                    </td>
                    <td>
                      {c.status === "ativa" ? <span className="badge done">ativa</span> : <span className="badge gold">aguardando pagamento</span>}
                      {bingos.length > 0 && <span className="badge gold"> 🎉 {bingos.map(lineLabel).join(", ")}</span>}
                      {c.lines.includes("full") && <span className="badge gold"> cheia!</span>}
                    </td>
                    <td className="num">{c.marked}/24</td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>
                      {c.status === "pendente" ? (
                        <button className="small" onClick={() => run(() => api(`/admin/bingo/cards/${c.id}/paid`, { method: "PUT", body: { paid: true } }), `Cartela #${c.code} ativada.`)}>
                          marcar como paga
                        </button>
                      ) : (
                        <button className="ghost small" onClick={() => run(() => api(`/admin/bingo/cards/${c.id}/paid`, { method: "PUT", body: { paid: false } }), `Cartela #${c.code} voltou para aguardando pagamento.`)}>
                          desativar
                        </button>
                      )}{" "}
                      <button className="ghost small" aria-expanded={open.has(c.id)} onClick={() => toggleOpen(c.id)}>
                        {open.has(c.id) ? "ocultar" : "ver"}
                      </button>{" "}
                      <button
                        className="danger small"
                        onClick={() => {
                          if (window.confirm(`Excluir a cartela #${c.code} de ${c.name}?`)) run(() => api(`/admin/bingo/cards/${c.id}`, { method: "DELETE" }));
                        }}
                      >
                        excluir
                      </button>
                    </td>
                  </tr>
                  {open.has(c.id) && (
                    <tr className="invite-row">
                      <td colSpan={5} style={{ maxWidth: 760 }}>
                        <div style={{ margin: "0 0 .5rem" }}>
                          <PrintCardButton card={c} />
                        </div>
                        <BingoGrid items={c.items} lines={c.lines} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {shown.length === 0 && <tr><td colSpan={5} className="muted">Nenhuma cartela aqui.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
