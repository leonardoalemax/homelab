"use client";

import { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "@/lib/api";

type AdminUser = {
  id: number;
  name: string;
  username: string | null;
  role: string;
  createdAt: string;
  picks: number;
  bolaoPaid: boolean;
};

export default function UsersAdmin() {
  const [rows, setRows] = useState<AdminUser[]>([]);
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState("");

  const load = useCallback(
    () => api<AdminUser[]>("/admin/users").then(setRows).catch((e) => setError(errMsg(e))),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  async function resetPassword(u: AdminUser) {
    if (!window.confirm(`Redefinir a senha de ${u.name}? Ela passa a ser RESETSUASENHA, as sessões abertas são encerradas e a pessoa precisa criar uma senha nova ao entrar.`)) return;
    setFlash("");
    await run(async () => {
      const r = await api<{ tempPassword: string }>(`/admin/users/${u.id}/reset-password`, { method: "POST", body: {} });
      setFlash(`Senha de ${u.name} redefinida. Avise para entrar como @${u.username} com a senha ${r.tempPassword} e criar uma nova.`);
    });
  }

  async function run(fn: () => Promise<unknown>) {
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError(errMsg(err));
    }
  }

  return (
    <>
      <div className="card">
        <h2 style={{ margin: 0 }}>Pessoas ({rows.length})</h2>
        <p className="muted" style={{ marginBottom: 0 }}>
          O cadastro é aberto (<b>/entrar</b>), mas a pessoa só palpita e entra no ranking do bolão depois que você confirma o pagamento aqui.
        </p>
        {error && <div className="msg err">{error}</div>}
        {flash && <div className="msg ok">{flash}</div>}
      </div>

      <div className="card scroll">
        <table className="table">
          <thead>
            <tr><th>Nome</th><th>Entrou em</th><th>Bolão</th><th className="num">Palpites</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td>
                  {editing === u.id ? (
                    <form
                      className="row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        run(async () => {
                          await api(`/admin/users/${u.id}`, { method: "PUT", body: { name: editName } });
                          setEditing(null);
                        });
                      }}
                    >
                      <input value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={60} autoFocus aria-label="Novo nome" style={{ width: 180 }} />
                      <button type="submit" className="small">salvar</button>
                      <button type="button" className="ghost small" onClick={() => setEditing(null)}>cancelar</button>
                    </form>
                  ) : (
                    <>
                      <b>{u.name}</b>
                      {u.username && u.username !== u.name && <span className="muted"> · @{u.username}</span>}
                      {u.role === "admin" && <span className="badge" style={{ marginLeft: ".4rem" }}>admin</span>}
                    </>
                  )}
                </td>
                <td className="muted">{new Date(u.createdAt).toLocaleDateString("pt-BR")}</td>
                <td>
                  {u.role === "admin" ? (
                    <span className="muted">—</span>
                  ) : u.bolaoPaid ? (
                    <span className="badge done">ativo</span>
                  ) : (
                    <span className="badge">aguardando pagamento</span>
                  )}
                </td>
                <td className="num">{u.picks}</td>
                <td>
                  <div className="actions">
                  {u.role !== "admin" && (
                    <>
                      <button
                        className={u.bolaoPaid ? "ghost small" : "small"}
                        onClick={() => run(() => api(`/admin/users/${u.id}/bolao-paid`, { method: "PUT", body: { paid: !u.bolaoPaid } }))}
                      >
                        {u.bolaoPaid ? "desativar bolão" : "ativar bolão"}
                      </button>
                    </>
                  )}
                  <button className="ghost small" onClick={() => { setEditing(u.id); setEditName(u.name); }}>renomear</button>
                  {u.role !== "admin" && (
                    <>
                      <button className="ghost small" onClick={() => resetPassword(u)}>resetar senha</button>
                    </>
                  )}
                  {u.role !== "admin" && (
                    <>
                      <button
                        className="danger small"
                        onClick={() => {
                          if (window.confirm(`Excluir ${u.name}? Os palpites e cartelas dela também serão apagados.`)) {
                            run(() => api(`/admin/users/${u.id}`, { method: "DELETE" }));
                          }
                        }}
                      >
                        excluir
                      </button>
                    </>
                  )}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="muted">Ninguém ainda.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
