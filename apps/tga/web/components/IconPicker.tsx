"use client";

import { useEffect, useMemo, useState } from "react";
import FaIcon from "@/components/FaIcon";

type Entry = { style: string; name: string; label: string; terms: string; key: string };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// Apelidos em português para as buscas mais comuns (o Font Awesome só tem termos em inglês).
const PT: Record<string, string> = {
  trofeu: "trophy", premio: "award", coracao: "heart", estrela: "star", musica: "music", microfone: "microphone",
  jogo: "game", jogos: "games", controle: "controller", chorar: "cry", choro: "cry", lagrima: "tear", riso: "laugh",
  risada: "laugh", palco: "microphone", camera: "camera", filme: "film", dinheiro: "money", aplauso: "clap", palma: "clap",
  pessoa: "user", pessoas: "users", familia: "people", cachorro: "dog", gato: "cat", fogo: "fire", raio: "bolt",
  relogio: "clock", tempo: "clock", tela: "tv", televisao: "tv", mundo: "globe", idioma: "language", lingua: "language",
  anuncio: "bullhorn", noticia: "newspaper", surpresa: "gift", presente: "gift", bomba: "bomb", sono: "bed", bocejo: "bed",
  roupa: "shirt", terno: "user-tie", vestido: "person-dress", espada: "sword", escudo: "shield", chave: "key", livro: "book",
  nuvem: "cloud", sol: "sun", lua: "moon", deus: "pray", ouvido: "ear", olho: "eye", mao: "hand", dedo: "hand",
};

export default function IconPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState<Entry[] | null>(null);
  const [q, setQ] = useState("");
  const [style, setStyle] = useState("todos");
  const [limit, setLimit] = useState(96);

  // a lista (~270 KB) só é baixada quando o admin abre o seletor
  useEffect(() => {
    if (!open || all) return;
    import("@/lib/fa-icons.json").then((m) =>
      setAll(
        (m.default as string[]).map((line) => {
          const [st, name, label, terms] = line.split("|");
          return { style: st, name, label, terms, key: norm(`${name} ${label} ${terms}`) };
        }),
      ),
    );
  }, [open, all]);

  const results = useMemo(() => {
    if (!all) return [];
    const words = norm(q).split(/\s+/).filter(Boolean).map((w) => PT[w] ?? w);
    const hits = all.filter((e) => (style === "todos" || e.style === style) && words.every((w) => e.key.includes(w)));
    if (words.length === 0) return hits;
    // nome exato primeiro, depois nome que começa com a busca, depois o nome que contém, depois só nos termos
    const rank = (e: Entry) => {
      const n = e.name;
      if (words.some((w) => n === w)) return 0;
      if (words.some((w) => n.startsWith(w))) return 1;
      if (words.some((w) => n.includes(w))) return 2;
      return 3;
    };
    return hits.map((e) => [rank(e), e] as const).sort((x, y) => x[0] - y[0] || x[1].name.length - y[1].name.length).map((x) => x[1]);
  }, [all, q, style]);

  return (
    <div className="icon-picker">
      <div className="row">
        <button type="button" className="ghost small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {value ? <FaIcon icon={value} /> : null} {value ? value.split(":")[1] : "escolher ícone"}
        </button>
        {value && (
          <button type="button" className="ghost small" onClick={() => onChange("")}>
            remover ícone
          </button>
        )}
      </div>
      {open && (
        <div className="icon-panel">
          <div className="row">
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setLimit(96);
              }}
              placeholder="Buscar: troféu, coração, microfone, playstation…"
              aria-label="Buscar ícone"
              autoFocus
            />
            <select value={style} onChange={(e) => { setStyle(e.target.value); setLimit(96); }} style={{ width: "auto" }} aria-label="Estilo do ícone">
              <option value="todos">Todos</option>
              <option value="solid">Sólidos</option>
              <option value="regular">Contorno</option>
              <option value="brands">Marcas</option>
            </select>
          </div>
          {!all ? (
            <p className="muted">Carregando ícones…</p>
          ) : results.length === 0 ? (
            <p className="muted">Nenhum ícone encontrado. A busca funciona melhor em inglês (por exemplo: trophy, heart, music).</p>
          ) : (
            <>
              <div className="icon-grid" role="listbox" aria-label="Ícones">
                {results.slice(0, limit).map((e) => {
                  const v = `${e.style}:${e.name}`;
                  return (
                    <button
                      key={v}
                      type="button"
                      role="option"
                      aria-selected={value === v}
                      className={value === v ? "on" : ""}
                      title={`${e.label} (${e.style})`}
                      onClick={() => {
                        onChange(v);
                        setOpen(false);
                      }}
                    >
                      <FaIcon icon={v} />
                    </button>
                  );
                })}
              </div>
              <div className="row" style={{ marginTop: ".4rem" }}>
                <span className="muted small-note">{results.length} ícones</span>
                {results.length > limit && (
                  <button type="button" className="ghost small" onClick={() => setLimit(limit + 192)}>
                    mostrar mais
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
