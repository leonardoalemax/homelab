"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, type User } from "@/lib/api";

export default function Entrar() {
  const router = useRouter();
  const [mode, setMode] = useState<"register" | "login">("register");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const register = mode === "register";
  const mismatch = register && confirm !== "" && password !== confirm;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (register && password !== confirm) {
      setError("As senhas não conferem.");
      return;
    }
    setBusy(true);
    try {
      let mustChange = false;
      if (register) {
        await api("/auth/register", { method: "POST", body: { username, password, confirm } });
      } else {
        const u = await api<User>("/auth/login", { method: "POST", body: { username, password } });
        mustChange = !!u.mustChangePassword;
      }
      router.push(mustChange ? "/nova-senha" : "/bolao");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao entrar");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form">
      <h1>{register ? "Criar conta" : "Entrar"}</h1>
      <p className="muted">
        {register
          ? "Escolha um username e uma senha para participar do bolão e do bingo."
          : "Já tem conta? Entre com seu username e senha."}
      </p>

      <div className="tabs">
        <button type="button" className={register ? "on" : ""} onClick={() => { setMode("register"); setError(""); }}>
          Criar conta
        </button>
        <button type="button" className={!register ? "on" : ""} onClick={() => { setMode("login"); setError(""); }}>
          Já tenho conta
        </button>
      </div>

      {!register && <p className="muted" style={{ fontSize: ".85rem" }}>Esqueceu a senha? Peça ao organizador para redefini-la.</p>}

      <form onSubmit={submit} className="card">
        <label htmlFor="username">{register ? "Escolha seu username" : "Username"}</label>
        <input
          id="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          minLength={register ? 3 : undefined}
          maxLength={24}
          required
        />
        {register && (
          <p className="muted" style={{ fontSize: ".8rem", marginTop: ".25rem" }}>
            É o nome que aparece no ranking e você pode trocar depois. 3 a 24 caracteres: letras, números, _ . -
          </p>
        )}
        <label htmlFor="password">{register ? "Crie uma senha" : "Senha"}</label>
        <input
          id="password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={register ? "new-password" : "current-password"}
          minLength={register ? 8 : undefined}
          required
        />
        {register && (
          <>
            <p className="muted" style={{ fontSize: ".8rem", marginTop: ".25rem" }}>
              Mínimo de 8 caracteres.
            </p>
            <label htmlFor="confirm">Confirme a senha</label>
            <input
              id="confirm"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              aria-invalid={mismatch}
              required
            />
            {mismatch && <div className="msg err">As senhas não conferem.</div>}
          </>
        )}

        {error && <div className="msg err">{error}</div>}
        <button type="submit" disabled={busy || mismatch} style={{ width: "100%", marginTop: ".75rem" }}>
          {busy ? "Aguarde…" : register ? "Criar conta e entrar" : "Entrar"}
        </button>
      </form>
    </div>
  );
}
