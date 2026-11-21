import type { BingoItem } from "@/lib/api";
import { cellsOfLine, FREE_POS } from "@/lib/bingo";

// Grade 5x5. Células marcadas ficam douradas; as que fazem parte de um bingo ficam preenchidas.
export default function BingoGrid({ items, lines }: { items: BingoItem[]; lines: string[] }) {
  const inLine = new Set(lines.flatMap(cellsOfLine));
  const byPos = new Map(items.map((i) => [i.position, i]));
  return (
    <div className="bingo-grid" role="grid" aria-label="Cartela de bingo">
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
        const cls = ["cell", it?.happened ? "on" : "", inLine.has(pos) ? "line" : ""].join(" ");
        return (
          <div key={pos} className={cls} role="gridcell" aria-selected={!!it?.happened}>
            {it?.happened && <span className="tick" aria-hidden>✓</span>}
            <span>{it?.label ?? ""}</span>
          </div>
        );
      })}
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
