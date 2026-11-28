// Ícones do Font Awesome guardados como "estilo:nome" (ex.: "solid:trophy", "brands:playstation").
export function faClass(icon: string): string | null {
  const m = /^(solid|regular|brands):([a-z0-9-]+)$/.exec(icon);
  return m ? `fa-${m[1]} fa-${m[2]}` : null;
}
