"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api } from "@/lib/api";

// "João Pedro" -> "joaopedro": sugestão de username a partir do nome cadastrado.
function suggestUsername(name: string) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9_.-]/g, "")
    .slice(0, 24);
}

function EntrarForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<"code" | "login">("code");
  const [code, setCode] = useState(params.get("codigo") ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [inviteName, setInviteName] = useState<string | null>(null);
  const [codeError, setCodeError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Quando o código está completo, descobre para quem é o convite.
  useEffect(() => {
    const clean = code.replace(/[^A-Za-z0-9]/g, "");
    setInviteName(null);
    setCodeError("");
    if (clean.length !== 8) return;
    let alive = true;
    const t = setTimeout(() => {
      api<{ name: string }>(`/auth/invite?code=${encodeURIComponent(clean)}`)
        .then((r) => {
          if (!alive) return;
          setInviteName(r.name);
          setUsername((u) => u || suggestUsername(r.name));
        })
        .catch((e) => alive && setCodeError(e instanceof Error ? e.message : "Código inválido"));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [code]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (mode === "code") {
        await api("/auth/redeem", { method: "POST", body: { code, username, password } });
      } else {
        await api("/auth/login", { method: "POST", body: { username, password } });
      }
      router.push("/bolao");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao entrar");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form">
      <h1>{mode === "code" && inviteName ? `Fala, ${inviteName}!` : "Entrar"}</h1>
      <p className="muted">
        {mode === "code"
          ? inviteName
            ? "Escolha seu username e uma senha para entrar no bolão."
            : "Primeira vez? Use o código do seu convite para criar sua conta."
          : "Já tem conta? Entre com seu username e senha."}
      </p>

      <div className="tabs">
        <button type="button" className={mode === "code" ? "on" : ""} onClick={() => setMode("code")}>
          Tenho um código
        </button>
        <button type="button" className={mode === "login" ? "on" : ""} onClick={() => setMode("login")}>
          Já tenho conta
        </button>
      </div>

      <form onSubmit={submit} className="card">
        {mode === "code" && (
          <>
            <label htmlFor="code">Código de convite</label>
            <input
              id="code"
              className="code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              required
            />
            {codeError && <div className="msg err">{codeError}</div>}
          </>
        )}
        <label htmlFor="username">{mode === "code" ? "Escolha seu username" : "Username"}</label>
        <input
          id="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          minLength={mode === "code" ? 3 : undefined}
          maxLength={24}
          required
        />
        {mode === "code" && (
          <p className="muted" style={{ fontSize: ".8rem", marginTop: ".25rem" }}>
            É o nome que aparece no ranking e você pode trocar depois. 3 a 24 caracteres: letras, números, _ . -
          </p>
        )}
        <label htmlFor="password">{mode === "code" ? "Crie uma senha" : "Senha"}</label>
        <input
          id="password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={mode === "code" ? "new-password" : "current-password"}
          minLength={mode === "code" ? 8 : undefined}
          required
        />
        {mode === "code" && (
          <p className="muted" style={{ fontSize: ".8rem", marginTop: ".25rem" }}>
            Mínimo de 8 caracteres.
          </p>
        )}

        {error && <div className="msg err">{error}</div>}
        <button type="submit" disabled={busy} style={{ width: "100%", marginTop: ".75rem" }}>
          {busy ? "Aguarde…" : mode === "code" ? "Criar conta e entrar" : "Entrar"}
        </button>
      </form>
    </div>
  );
}

export default function Entrar() {
  return (
    <Suspense fallback={<p className="muted">Carregando…</p>}>
      <EntrarForm />
    </Suspense>
  );
}
