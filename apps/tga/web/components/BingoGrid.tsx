"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { BingoItem } from "@/lib/api";
import FaIcon from "@/components/FaIcon";
import { cellsOfLine, FREE_POS } from "@/lib/bingo";

const MIN_FONT = 8; // px: menor fonte que o ajuste automático aceita

// Grade 5x5 de casas quadradas. Células marcadas ficam douradas; as que fazem parte de um bingo ficam preenchidas.
// Se o texto de uma casa não couber, a fonte dela diminui até caber (mínimo de 8px); tocar numa casa mostra o texto completo.
export default function BingoGrid({ items, lines }: { items: BingoItem[]; lines: string[] }) {
  const inLine = new Set(lines.flatMap(cellsOfLine));
  const byPos = new Map(items.map((i) => [i.position, i]));
  const ref = useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = useState(false);
  const [sel, setSel] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // tooltip da descrição: abre ao passar o mouse/focar e fica fixo ao clicar/tocar
  const [tip, setTip] = useState<{ pos: number; x: number; y: number; below: boolean; pinned: boolean } | null>(null);

  const openTip = (pos: number, el: HTMLElement, pinned: boolean) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const w = wrap.getBoundingClientRect();
    const c = el.getBoundingClientRect();
    const below = pos < 10; // duas primeiras linhas: abre embaixo para não sair da tela
    setTip({ pos, x: c.left - w.left + c.width / 2, y: below ? c.bottom - w.top + 6 : c.top - w.top - 6, below, pinned });
  };

  useEffect(() => {
    if (!tip?.pinned) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest?.(".cell[data-tip]")) setTip(null);
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, [tip?.pinned]);

  useEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    const fit = () => {
      let anyClipped = false;
      grid.querySelectorAll<HTMLElement>(".cell:not(.free)").forEach((el) => {
        el.style.fontSize = "";
        let size = parseFloat(getComputedStyle(el).fontSize);
        const over = () => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
        while (over() && size > MIN_FONT) {
          size -= 0.5;
          el.style.fontSize = `${size}px`;
        }
        if (over()) anyClipped = true;
      });
      setClipped(anyClipped);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(grid);
    return () => ro.disconnect();
  }, [items]);

  const chosen = sel != null ? byPos.get(sel) : undefined;
  const tipItem = tip ? byPos.get(tip.pos) : undefined;
  const wrapW = wrapRef.current?.clientWidth ?? 300;
  const tipW = Math.min(260, wrapW);
  const tipStyle: CSSProperties | undefined = tip
    ? {
        width: tipW,
        left: Math.min(Math.max(tip.x, tipW / 2), wrapW - tipW / 2),
        top: tip.y,
        transform: tip.below ? "translateX(-50%)" : "translate(-50%, -100%)",
      }
    : undefined;

  return (
    <div className="bingo-wrap" ref={wrapRef}>
      <div className="bingo-grid" role="grid" aria-label="Cartela de bingo" ref={ref}>
        {Array.from({ length: 25 }, (_, pos) => {
          if (pos === FREE_POS) {
            // coringa: logo do site, sempre marcado
            return (
              <div key={pos} className={["cell", "free", inLine.has(pos) ? "line" : ""].join(" ")} role="gridcell" aria-selected aria-label="Coringa TGA 2026">
                <FreeCell />
              </div>
            );
          }
          const it = byPos.get(pos);
          const cls = ["cell", it?.happened ? "on" : "", inLine.has(pos) ? "line" : "", sel === pos ? "picked" : ""].join(" ");
          return (
            <div
              key={pos}
              className={cls}
              role="gridcell"
              aria-selected={!!it?.happened}
              tabIndex={it ? 0 : undefined}
              data-tip={it?.description ? "1" : undefined}
              onMouseEnter={(e) => it?.description && !tip?.pinned && openTip(pos, e.currentTarget, false)}
              onMouseLeave={() => !tip?.pinned && setTip(null)}
              onFocus={(e) => it?.description && !tip?.pinned && openTip(pos, e.currentTarget, false)}
              onBlur={() => !tip?.pinned && setTip(null)}
              onClick={(e) => {
                if (!it) return;
                setSel(sel === pos ? null : pos);
                if (it.description) {
                  if (tip?.pinned && tip.pos === pos) setTip(null);
                  else openTip(pos, e.currentTarget, true);
                }
              }}
              onKeyDown={(e) => {
                if (it && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  e.currentTarget.click();
                }
              }}
            >
              {it?.description && <span className="info" aria-hidden>i</span>}
              {it?.happened && <span className="tick" aria-hidden>✓</span>}
              <FaIcon icon={it?.icon} className="cell-icon" />
              <span>{it?.label ?? ""}</span>
            </div>
          );
        })}
      </div>
      {tip && tipItem?.description && (
        <div className="cell-tip" role="tooltip" style={tipStyle}>
          <b>{tipItem.label}</b>
          <span>{tipItem.description}</span>
        </div>
      )}
      {chosen ? (
        <p className="cell-caption">
          {chosen.happened ? "✓ " : ""}
          {chosen.label}
        </p>
      ) : (
        clipped && <p className="cell-caption muted">Toque em uma casa para ler o texto completo.</p>
      )}
    </div>
  );
}

export function FreeCell() {
  return (
    <span className="free-logo">
      <span className="brand-mark">★</span>
      <b>TGA</b>
      <small>2026</small>
    </span>
  );
}
