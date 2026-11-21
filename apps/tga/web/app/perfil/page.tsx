"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, ApiError, type User } from "@/lib/api";

export default function Perfil() {
  const [me, setMe] = useState<User | null | undefined>(undefined);
  const [username, setUsername] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<User>("/me")
      .then((u) => {
        setMe(u);
        setUsername(u.username);
      })
      .catch(() => setMe(null));
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const u = await api<User>("/me/username", { method: "PUT", body: { username } });
      setMe(u);
      setUsername(u.username);
      setMsg({ kind: "ok", text: "Username atualizado! Ele já aparece assim no ranking." });
    } catch (err) {
      setMsg({ kind: "err", text: err instanceof ApiError || err instanceof Error ? err.message : "Falha ao salvar" });
    } finally {
      setBusy(false);
    }
  }

  if (me === undefined) return <p className="muted">Carregando…</p>;
  if (me === null) {
    return (
      <div className="card" style={{ textAlign: "center" }}>
        <h1>Meu perfil</h1>
        <p className="muted">Entre para ver seu perfil.</p>
        <Link href="/entrar" className="btn">Entrar</Link>
      </div>
    );
  }

  return (
    <div className="form">
      <h1>Meu perfil</h1>
      <p className="muted">É assim que você aparece no ranking. Pode trocar quando quiser.</p>
      <form className="card" onSubmit={save}>
        <label htmlFor="username">Username</label>
        <input
          id="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          minLength={3}
          maxLength={24}
          autoComplete="username"
          required
        />
        <p className="muted" style={{ fontSize: ".8rem", marginTop: ".25rem" }}>
          3 a 24 caracteres: letras, números, _ . -
        </p>
        {msg && <div className={`msg ${msg.kind}`}>{msg.text}</div>}
        <button type="submit" disabled={busy || username === me.username} style={{ width: "100%", marginTop: ".5rem" }}>
          {busy ? "Salvando…" : "Salvar"}
        </button>
      </form>
    </div>
  );
}
