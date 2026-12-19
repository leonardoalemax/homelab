"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

/** Status de um sync em segundo plano (GET /api/sync/trophies ou /api/sync/achievements). */
export type SyncJobStatus = {
  running: boolean;
  started_at: string | null;
  finished_at: string | null;
  account: string;
  accounts_done: number;
  accounts_total: number;
  games_done: number;
  games_total: number;
  saved: number;
  accounts: { account: string; games: number; level: number; achievements?: number }[];
  errors: string[];
  error?: string;
};

/**
 * Dispara e acompanha um sync em segundo plano: POST no caminho inicia, GET a
 * cada 2s enquanto roda. Chama onSaved quando entra um lote novo no banco e no
 * fim, para a página recarregar os dados. Retoma sozinho se a página abrir com
 * o sync já rodando.
 */
export function useSyncJob(path: string, onSaved: () => void, enabled = true) {
  const [status, setStatus] = useState<SyncJobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  // só mostra o resultado de um sync que esta página viu rodar
  const [seen, setSeen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saved = useRef(0);
  const wasRunning = useRef(false);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const poll = useCallback(async () => {
    try {
      const st = await api<SyncJobStatus>(path);
      setStatus(st);
      setError(null);
      if (st.running) {
        setSeen(true);
        if (!wasRunning.current) saved.current = st.saved;
        wasRunning.current = true;
        if (st.saved !== saved.current) {
          saved.current = st.saved;
          onSavedRef.current();
        }
        timer.current = setTimeout(poll, 2000);
      } else if (wasRunning.current) {
        wasRunning.current = false;
        onSavedRef.current();
      }
    } catch (e) {
      setError((e as Error).message);
      if (wasRunning.current) timer.current = setTimeout(poll, 5000);
    }
  }, [path]);

  useEffect(() => {
    setStatus(null);
    setSeen(false);
    setError(null);
    wasRunning.current = false;
    if (enabled) poll();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poll, enabled]);

  async function start() {
    setError(null);
    setSeen(true);
    if (timer.current) clearTimeout(timer.current);
    try {
      await api(path, { method: "POST" });
    } catch (e) {
      // 409: já está rodando; acompanha mesmo assim
      if (!/rodando/.test((e as Error).message)) {
        setError((e as Error).message);
        return;
      }
    }
    // o job zera "saved" ao começar; mesmo se terminar antes do 1º GET, recarrega no fim
    wasRunning.current = true;
    saved.current = 0;
    poll();
  }

  return { status: seen ? status : status?.running ? status : null, running: Boolean(status?.running), error, start };
}
