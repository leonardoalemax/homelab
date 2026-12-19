import type { ReactNode } from "react";
import { platformTone } from "./platform";

export type Tone = "neutral" | "info" | "ok" | "warn" | "bad" | "accent";

/** Etiqueta em pílula, com fundo suave na cor do tom. */
export function Pill({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`ui-pill ui-pill--${tone}`} title={title}>
      {children}
    </span>
  );
}

/** Plataforma com a cor dela (a mesma da faixa do cartão de jogo). */
export function PlatformBadge({ platform }: { platform: string }) {
  return <span className={`ui-plat ui-plat--${platformTone(platform)}`}>{platform}</span>;
}
