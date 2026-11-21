export const FREE_POS = 12; // coringa do meio

// Posições das linhas numa cartela 5x5 (0..24, da esquerda para a direita, de cima para baixo).
export function cellsOfLine(kind: string): number[] {
  if (kind === "full") return Array.from({ length: 25 }, (_, i) => i);
  if (kind === "diag-1") return [0, 6, 12, 18, 24];
  if (kind === "diag-2") return [4, 8, 12, 16, 20];
  const n = Number(kind.split("-")[1]) - 1;
  if (kind.startsWith("row-")) return [0, 1, 2, 3, 4].map((c) => n * 5 + c);
  if (kind.startsWith("col-")) return [0, 1, 2, 3, 4].map((r) => r * 5 + n);
  return [];
}

export function lineLabel(kind: string): string {
  if (kind === "full") return "cartela cheia";
  if (kind === "diag-1") return "diagonal ↘";
  if (kind === "diag-2") return "diagonal ↙";
  if (kind.startsWith("row-")) return `linha ${kind.split("-")[1]}`;
  if (kind.startsWith("col-")) return `coluna ${kind.split("-")[1]}`;
  return kind;
}

// Só linhas (não conta "cartela cheia") para o selo de bingos.
export const bingoLines = (lines: string[]) => lines.filter((l) => l !== "full");
