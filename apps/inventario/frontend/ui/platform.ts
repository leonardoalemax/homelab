export type PlatformTone = "ps4" | "ps5" | "sw1" | "sw2" | "xbox" | "pc";

/**
 * Cor de cada plataforma (tokens --plat-*): azul escuro no PS4, azul vivo no
 * PS5, vermelho Nintendo no Switch, vinho no Switch 2,
 * verde no Xbox e ardósia no PC/Steam.
 */
export function platformTone(platform?: string | null): PlatformTone {
  const p = (platform ?? "").toLowerCase().replace(/\s+/g, "");
  if (p.includes("xbox")) return "xbox";
  if (p.includes("switch2")) return "sw2";
  if (p.includes("switch") || p.includes("nintendo")) return "sw1";
  if (p.includes("ps5")) return "ps5";
  if (p.includes("ps") || p.includes("playstation")) return "ps4";
  return "pc";
}
