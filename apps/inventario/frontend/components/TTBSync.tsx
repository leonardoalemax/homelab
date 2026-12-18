"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, fmtHours } from "@/lib/api";

type Status = {
  running: boolean;
  total: number;
  done: number;
  updated: number;
  linked?: number;
  cached?: number;
  not_found: string[];
  matched: { id: number; title: string; igdb_id: number; hours: number }[];
  error?: string;
  finished_at: string | null;
};

/**
 * Sync de tempos pelo IGDB: devolve o botão (pro topo da página), o painel de
 * progresso/resultado e watch() pra começar a acompanhar um sync disparado por
 * fora (ex.: depois da importação da Steam). O sync roda no backend; aqui só
 * acompanhamos GET /api/sync/ttb a cada 2s enquanto ele estiver rodando.
 */
export function useTTBSync(onFinished: () => void, enabled: boolean) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  // só mostra o resultado de um sync que esta página viu rodar
  const [seen, setSeen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasRunning = useRef(false);

  const poll = useCallback(async () => {
    try {
      const st = await api<Status>("sync/ttb");
      setStatus(st);
      if (st.running) {
        wasRunning.current = true;
        setSeen(true);
        timer.current = setTimeout(poll, 2000);
      } else if (wasRunning.current) {
        wasRunning.current = false;
        onFinished();
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [onFinished]);

  // retoma o acompanhamento se o sync já estiver rodando (ex.: página recarregada)
  useEffect(() => {
    if (enabled) poll();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poll, enabled]);

  const watch = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    poll();
  }, [poll]);

  async function start(retry = false) {
    setError(null);
    setShowDetails(false);
    setSeen(true);
    try {
      await api(`sync/ttb${retry ? "?retry=true" : ""}`, { method: "POST" });
    } catch (e) {
      setError((e as Error).message);
    }
    poll();
  }

  const running = status?.running;
  const finished = seen && status && !running && status.finished_at;

  const button = (
    <button type="button" className="btn" onClick={() => start()} disabled={running} title="Liga os jogos ao IGDB pelo título e preenche o tempo pra terminar dos que estão sem horas">
      {running ? `IGDB ${status!.done}/${status!.total}…` : "Buscar tempos (IGDB)"}
    </button>
  );

  const panel = (
    <>
      {error ? <p className="error ttb-msg">{error}</p> : null}
      {running ? (
        <div className="ttb-msg notice">
          Consultando o IGDB: {status!.done} de {status!.total} jogos…
          <div className="progress">
            <div style={{ width: `${status!.total ? (status!.done / status!.total) * 100 : 0}%` }} />
          </div>
        </div>
      ) : null}
      {finished ? (
        <div className={`ttb-msg ${status.error ? "error" : "notice"}`}>
          {status.error ? (
            <>Sync do IGDB parou: {status.error}</>
          ) : status.total === 0 && !status.cached ? (
            <>IGDB: nada pendente, todos já estão ligados ou já foram consultados.</>
          ) : (
            <>
              IGDB: {status.updated} {status.updated === 1 ? "jogo ganhou" : "jogos ganharam"} tempo pra terminar
              {status.linked ? `, ${status.linked} ${status.linked === 1 ? "jogo que já tinha tempo foi ligado" : "que já tinham tempo foram ligados"}` : ""}
              {status.cached ? `, ${status.cached} ${status.cached === 1 ? "jogo do IGDB baixado" : "jogos do IGDB baixados"} pro cache (título, capa e data)` : ""}
              {status.not_found.length ? `, ${status.not_found.length} sem dado no IGDB` : ""}.
            </>
          )}{" "}
          {status.matched.length || status.not_found.length ? (
            <button type="button" className="linklike" onClick={() => setShowDetails((v) => !v)}>
              {showDetails ? "esconder detalhes" : "ver detalhes"}
            </button>
          ) : null}
          {" · "}
          <button type="button" className="linklike" onClick={() => start(true)} title="Consulta de novo inclusive os que o IGDB não tinha">
            tentar de novo os sem dado
          </button>
          {showDetails ? (
            <div className="ttb-details">
              {status.matched.length ? (
                <div>
                  <strong>Preenchidos</strong>
                  <ul>
                    {status.matched.map((m) => (
                      <li key={m.id}>
                        <Link href={`/jogos/${m.id}`}>{m.title}</Link> — {fmtHours(m.hours)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {status.not_found.length ? (
                <div>
                  <strong>Sem dado no IGDB</strong>
                  <p className="muted small">Preencha à mão ou ponha o “IGDB id” certo no jogo e rode de novo.</p>
                  <ul>
                    {status.not_found.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );

  return { button, panel, watch, start, running: Boolean(running), status };
}
