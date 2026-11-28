"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import FaIcon from "@/components/FaIcon";
import { FreeCell } from "@/components/BingoGrid";
import type { BingoCard } from "@/lib/api";
import { FREE_POS } from "@/lib/bingo";

// Botão "Exportar PDF": monta uma folha própria para impressão (A4) e abre o diálogo de impressão do navegador,
// onde dá para imprimir ou escolher "Salvar como PDF". A folha só existe enquanto imprime.
export default function PrintCardButton({ card, label = "Exportar PDF" }: { card: BingoCard; label?: string }) {
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!printing) return;
    const oldTitle = document.title;
    document.title = `Cartela ${card.code}`; // vira o nome sugerido do arquivo PDF
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    let cancelled = false;
    // espera a folha ser desenhada e as fontes (ícones) carregarem antes de abrir a impressão
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        document.fonts.ready.then(() => {
          if (!cancelled) window.print();
        });
      }),
    );
    return () => {
      cancelled = true;
      window.removeEventListener("afterprint", done);
      document.title = oldTitle;
    };
  }, [printing, card.code]);

  return (
    <>
      <button type="button" className="ghost small" onClick={() => setPrinting(true)} disabled={printing || card.status !== "ativa"}>
        🖨 {label}
      </button>
      {printing && createPortal(<PrintSheet card={card} />, document.body)}
    </>
  );
}

// textos muito longos encolhem um pouco para caber na casa de 3,5 cm
function fontFor(label?: string): { fontSize?: string } {
  const n = label?.length ?? 0;
  return n > 90 ? { fontSize: "7pt" } : n > 60 ? { fontSize: "8pt" } : {};
}

export function PrintSheet({ card }: { card: BingoCard }) {
  const byPos = new Map(card.items.map((i) => [i.position, i]));
  // eventos com descrição viram nota de rodapé numerada (no papel não existe tooltip)
  const notes: { n: number; label: string; description: string }[] = [];
  const noteOf = new Map<number, number>();
  for (let pos = 0; pos < 25; pos++) {
    const it = byPos.get(pos);
    if (it?.description) {
      notes.push({ n: notes.length + 1, label: it.label, description: it.description });
      noteOf.set(pos, notes.length);
    }
  }

  return (
    <div className="print-sheet">
      <header className="ps-head">
        <div className="ps-brand">★ TGA 2026</div>
        <div>
          <div className="ps-title">Bingo · The Game Awards 2026</div>
          <div className="ps-sub">
            Cartela <span className="uuid">#{card.code}</span>
          </div>
          <div className="ps-sub">
            Jogador: {card.name}
            {card.username && card.username !== card.name ? ` (@${card.username})` : ""}
          </div>
        </div>
      </header>

      <div className="ps-grid">
        {Array.from({ length: 25 }, (_, pos) => {
          if (pos === FREE_POS) {
            return (
              <div key={pos} className="ps-cell ps-free">
                <FreeCell />
              </div>
            );
          }
          const it = byPos.get(pos);
          return (
            <div key={pos} className="ps-cell" style={fontFor(it?.label)}>
              <span className="ps-box" aria-hidden />
              <FaIcon icon={it?.icon} className="ps-icon" />
              <span>
                {it?.label}
                {noteOf.has(pos) && <sup>{noteOf.get(pos)}</sup>}
              </span>
            </div>
          );
        })}
      </div>

      <p className="ps-how">
        Marque cada casa quando o evento acontecer na transmissão. A casa do meio (★ TGA 2026) já vale como marcada. Fecha
        bingo quem completar uma <b>linha</b> ou uma <b>coluna</b> inteira (diagonais não contam).
      </p>
      {notes.length > 0 && (
        <ol className="ps-notes">
          {notes.map((n) => (
            <li key={n.n} value={n.n}>
              <b>{n.label}:</b> {n.description}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
