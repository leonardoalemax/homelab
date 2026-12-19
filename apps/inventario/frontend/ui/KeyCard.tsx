"use client";

import { useState } from "react";
import { platformTone } from "./platform";

export type KeyCardProps = {
  /** Nome do jogo: vai no rótulo quando não há capa (e no alt). */
  title: string;
  /** Capa (IGDB t_cover_big, 3:4). Sem ela, ou se falhar, vira um degradê a partir do título. */
  cover?: string | null;
  /** Plataforma (PS4, PS5, Switch, Switch 2, PC…): dá a cor do plástico e vai gravada no topo. */
  platform?: string | null;
  /** Só o formato, sem textos: para miniaturas (abaixo de ~80 px). */
  compact?: boolean;
  /** Esmaecido (ex.: item da coleção fora do backlog). */
  dimmed?: boolean;
  /** Sem jogo ligado: contorno tracejado no lugar do rótulo. */
  missing?: boolean;
  className?: string;
};

/**
 * Capa do jogo no formato de cartão de jogo: corpo de plástico na cor da
 * plataforma, com contorno escuro por fora, filete claro por dentro e o canto
 * cortado; frisos e nome da plataforma em baixo relevo no topo e o rótulo
 * (só a arte) rebaixado.
 * A largura vem do pai; a altura segue a proporção 100:146.
 */
export function KeyCard({ title, cover, platform, compact, dimmed, missing, className = "" }: KeyCardProps) {
  const [broken, setBroken] = useState(false);
  const showImg = Boolean(cover) && !broken && !missing;
  const cls = ["ui-keycard", compact && "ui-keycard--compact", dimmed && "ui-keycard--dim", missing && "ui-keycard--missing", className].filter(Boolean).join(" ");
  const style = { "--kc-art": artFor(title), "--kc-plat": `var(--plat-${platformTone(platform)})` } as React.CSSProperties;

  return (
    <div className={cls} style={style}>
      <div className="ui-keycard__case">
        <div className="ui-keycard__shell">
          <span className="ui-keycard__grip" aria-hidden="true" />
          {/* nome da plataforma gravado em baixo relevo no plástico, acima do rótulo */}
          <span className="ui-keycard__plat">{compact ? null : platform}</span>
          <div className="ui-keycard__label">
            {showImg ? <img src={cover!} alt={compact ? "" : title} loading="lazy" onError={() => setBroken(true)} /> : null}
            {missing ? (
              <span className="ui-keycard__missing" aria-hidden="true">
                ?
              </span>
            ) : (
              showImg || compact ? null : <span className="ui-keycard__title">{title}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Degradê estável por título (a mesma cor sempre para o mesmo jogo). */
export function artFor(title: string) {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return `linear-gradient(160deg, hsl(${hue} 55% 58%), hsl(${(hue + 40) % 360} 55% 24%))`;
}
