export type PlatformTone = "ps" | "nin" | "pc";

/** Cor de cada plataforma: azul PlayStation, vermelho Nintendo, ardósia PC/Steam. */
export function platformTone(platform?: string | null): PlatformTone {
  const p = (platform ?? "").toLowerCase();
  if (p.includes("ps") || p.includes("playstation")) return "ps";
  if (p.includes("switch") || p.includes("nintendo")) return "nin";
  return "pc";
}
