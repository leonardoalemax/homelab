"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, errMsg } from "@/lib/api";

// Troca obrigatória depois que o organizador redefine a senha.
export default function NovaSenha() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const mismatch = confirm !== "" && password !== confirm;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api("/me/password", { method: "PUT", body: { password, confirm } });
      router.push("/bolao");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form">
      <h1>Crie uma senha nova</h1>
      <p className="muted">Sua senha foi redefinida pelo organizador. Escolha uma nova para continuar.</p>
      <form onSubmit={submit} className="card">
        <label htmlFor="password">Nova senha</label>
        <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
        <p className="muted" style={{ fontSize: ".8rem", marginTop: ".25rem" }}>Mínimo de 8 caracteres.</p>
        <label htmlFor="confirm">Confirme a nova senha</label>
        <input id="confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" aria-invalid={mismatch} required />
        {mismatch && <div className="msg err">As senhas não conferem.</div>}
        {error && <div className="msg err">{error}</div>}
        <button type="submit" disabled={busy || mismatch} style={{ width: "100%", marginTop: ".75rem" }}>
          {busy ? "Aguarde…" : "Salvar nova senha"}
        </button>
      </form>
    </div>
  );
}
