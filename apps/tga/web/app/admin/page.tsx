"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { api, errMsg } from "@/lib/api";

type AdminUser = {
  id: number;
  name: string;
  username: string | null;
  role: string;
  status: "pendente" | "ativo";
  createdAt: string;
  picks: number;
  code: string | null;
};

// Tags do template: <name> nome cadastrado · <code> código · <link> endereço de entrada com o código.
const TAGS: [string, string][] = [
  ["<name>", "nome da pessoa"],
  ["<code>", "código do convite"],
  ["<link>", "link de entrada já com o código"],
];

function renderInvite(template: string, name: string, code: string) {
  const link = `${window.location.origin}/entrar?codigo=${code}`;
  return template
    .replace(/<name>/gi, name)
    .replace(/<code>/gi, code)
    .replace(/<link>/gi, link);
}

export default function UsersAdmin() {
  const [rows, setRows] = useState<AdminUser[]>([]);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [open, setOpen] = useState<Set<number>>(new Set());

  // template editável (rascunho x salvo)
  const [saved, setSaved] = useState("");
  const [draft, setDraft] = useState("");
  const [defaultTpl, setDefaultTpl] = useState("");
  const [showTpl, setShowTpl] = useState(false);
  const dirty = draft !== saved;

  const load = useCallback(
    () => api<AdminUser[]>("/admin/users").then(setRows).catch((e) => setError(errMsg(e))),
    [],
  );
  useEffect(() => {
    load();
    api<{ template: string; default: string }>("/admin/invite-template")
      .then((t) => {
        setSaved(t.template);
        setDraft(t.template);
        setDefaultTpl(t.default);
      })
      .catch((e) => setError(errMsg(e)));
  }, [load]);

  const tell = (text: string) => {
    setFlash(text);
    setTimeout(() => setFlash(""), 4000);
  };

  const toggle = (id: number, force?: boolean) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (force ?? !next.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });

  async function copy(name: string, code: string) {
    try {
      await navigator.clipboard.writeText(renderInvite(draft, name, code));
      tell(`Mensagem de ${name} copiada! Cole na conversa.`);
    } catch {
      tell("O navegador bloqueou a cópia. Selecione o texto da mensagem e copie manualmente.");
    }
  }

  async function saveTemplate(value: string) {
    setError("");
    try {
      const t = await api<{ template: string }>("/admin/invite-template", { method: "PUT", body: { template: value } });
      setSaved(t.template);
      setDraft(t.template);
      tell(value.trim() === "" ? "Template restaurado para o padrão." : "Template salvo.");
    } catch (err) {
      setError(errMsg(err));
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const u = await api<AdminUser>("/admin/users", { method: "POST", body: { name } });
      setName("");
      await load();
      if (u.code) {
        toggle(u.id, true); // já abre a mensagem da pessoa recém-criada
        copy(u.name, u.code);
      }
    } catch (err) {
      setError(errMsg(err));
    }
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
      <form className="card" onSubmit={add}>
        <h2>Convidar alguém</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Dê um nome para a pessoa. O convite é gerado na hora e a mensagem já vai para a sua área de transferência. Ela
          escolhe o username e a senha dela ao entrar (e pode trocar o username depois).
        </p>
        <div className="row">
          <div className="grow">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome (ex.: Fulano)" maxLength={60} required aria-label="Nome" />
          </div>
          <button type="submit">Criar e copiar convite</button>
        </div>
        {error && <div className="msg err">{error}</div>}
        {flash && <div className="msg ok">{flash}</div>}
      </form>

      <section className="card">
        <div className="row">
          <div className="grow">
            <h2 style={{ margin: 0 }}>Mensagem de convite</h2>
            <span className="muted">Um modelo só, usado para todo mundo.</span>
          </div>
          <button type="button" className="ghost small" aria-expanded={showTpl} onClick={() => setShowTpl(!showTpl)}>
            {showTpl ? "fechar modelo" : "editar modelo"}
          </button>
        </div>
        {showTpl && (
          <div style={{ marginTop: ".75rem" }}>
            <label htmlFor="tpl">Modelo da mensagem</label>
            <textarea id="tpl" rows={9} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={2000} />
            <div className="tags">
              {TAGS.map(([tag, desc]) => (
                <button
                  key={tag}
                  type="button"
                  className="tag"
                  title={`Inserir ${tag} — ${desc}`}
                  onClick={() => setDraft((d) => d + tag)}
                >
                  <span className="code">{tag}</span> <span className="muted">{desc}</span>
                </button>
              ))}
            </div>
            <div className="row" style={{ marginTop: ".5rem" }}>
              <button type="button" disabled={!dirty} onClick={() => saveTemplate(draft)}>salvar modelo</button>
              <button type="button" className="ghost" disabled={!dirty} onClick={() => setDraft(saved)}>descartar</button>
              <button
                type="button"
                className="ghost"
                disabled={draft === defaultTpl && saved === defaultTpl}
                onClick={() => saveTemplate("")}
              >
                restaurar padrão
              </button>
              {dirty && <span className="muted">alterações não salvas (a prévia abaixo já usa o rascunho)</span>}
            </div>
          </div>
        )}
      </section>

      <div className="card scroll">
        <h2>Pessoas ({rows.length})</h2>
        <table className="table">
          <thead>
            <tr><th>Nome</th><th>Status</th><th className="num">Palpites</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((u) => {
              const pending = u.status === "pendente" && u.code;
              const expanded = open.has(u.id);
              return (
                <Fragment key={u.id}>
                  <tr>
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
                          {u.username && <span className="muted"> · @{u.username}</span>}
                          {u.role === "admin" && <span className="badge" style={{ marginLeft: ".4rem" }}>admin</span>}
                        </>
                      )}
                    </td>
                    <td>
                      {pending ? (
                        <>
                          <span className="badge">aguardando</span> <span className="code muted">{u.code}</span>
                        </>
                      ) : (
                        <span className="badge done">ativo</span>
                      )}
                    </td>
                    <td className="num">{u.picks}</td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>
                      {pending && (
                        <>
                          <button className="small" aria-expanded={expanded} onClick={() => toggle(u.id)}>
                            {expanded ? "ocultar mensagem" : "mensagem"}
                          </button>{" "}
                          <button className="ghost small" onClick={() => run(() => api(`/admin/users/${u.id}/code`, { method: "POST", body: {} }))}>novo código</button>{" "}
                        </>
                      )}
                      <button className="ghost small" onClick={() => { setEditing(u.id); setEditName(u.name); }}>renomear</button>
                      {u.role !== "admin" && (
                        <>
                          {" "}
                          <button
                            className="danger small"
                            onClick={() => {
                              if (window.confirm(`Excluir ${u.name}? Os palpites dela também serão apagados.`)) {
                                run(() => api(`/admin/users/${u.id}`, { method: "DELETE" }));
                              }
                            }}
                          >
                            excluir
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                  {pending && expanded && (
                    <tr className="invite-row">
                      <td colSpan={4}>
                        <label htmlFor={`msg-${u.id}`}>Mensagem de convite para {u.name}</label>
                        <textarea
                          id={`msg-${u.id}`}
                          readOnly
                          rows={8}
                          value={renderInvite(draft, u.name, u.code!)}
                          onFocus={(e) => e.currentTarget.select()}
                        />
                        <div className="row" style={{ marginTop: ".5rem" }}>
                          <button type="button" onClick={() => copy(u.name, u.code!)}>copiar mensagem</button>
                          <button type="button" className="ghost" onClick={() => toggle(u.id, false)}>fechar</button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={4} className="muted">Ninguém ainda. Cadastre a primeira pessoa acima.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

