import { Icon } from "./Icon";

export type TrophyKind = "platinum" | "gold" | "silver" | "bronze";

const KINDS: { kind: TrophyKind; label: string }[] = [
  { kind: "platinum", label: "Platina" },
  { kind: "gold", label: "Ouro" },
  { kind: "silver", label: "Prata" },
  { kind: "bronze", label: "Bronze" },
];

/**
 * Contagem de troféus por tipo (platina, ouro, prata, bronze), cada um com
 * o troféu na sua cor. Com `defined`, mostra "ganhos/total" e esconde os tipos
 * que o jogo não tem.
 */
export function TrophyCounts({
  earned,
  defined,
  size = "md",
}: {
  earned: Record<TrophyKind, number>;
  defined?: Record<TrophyKind, number>;
  size?: "sm" | "md";
}) {
  const shown = KINDS.filter(({ kind }) => !defined || defined[kind] > 0);
  return (
    <ul className={`ui-trophies ui-trophies--${size}`} aria-label="Troféus">
      {shown.map(({ kind, label }) => {
        const text = defined ? `${earned[kind]}/${defined[kind]}` : String(earned[kind]);
        const done = defined ? earned[kind] >= defined[kind] : earned[kind] > 0;
        return (
          <li key={kind} className={`ui-trophy ui-trophy--${kind} ${done ? "" : "ui-trophy--pending"}`} title={`${label}: ${text}`}>
            <Icon name="trophy" size={size === "sm" ? 13 : 16} strokeWidth={2.4} />
            <span className="ui-sr-only">{label}</span>
            <span className="ui-trophy__n">{text}</span>
          </li>
        );
      })}
    </ul>
  );
}
