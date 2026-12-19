import { KeyCard, type KeyCardProps } from "./KeyCard";

type Card = Pick<KeyCardProps, "title" | "cover" | "platform" | "missing">;

/**
 * Cópias do mesmo jogo como cartões empilhados: o primeiro fica na frente e
 * os outros aparecem atrás, deslocados para cima e para a direita (até 3).
 * Ocupa a mesma largura que um KeyCard solto; a frente encolhe para caber.
 */
export function KeyCardStack({ cards, compact, dimmed, className = "" }: { cards: Card[]; compact?: boolean; dimmed?: boolean; className?: string }) {
  const shown = cards.slice(0, 3);
  if (shown.length <= 1) {
    const c = shown[0];
    return c ? <KeyCard {...c} compact={compact} dimmed={dimmed} className={className} /> : null;
  }
  const cls = ["ui-keystack", dimmed && "ui-keystack--dim", className].filter(Boolean).join(" ");
  return (
    <div className={cls} style={{ "--ks-n": shown.length - 1 } as React.CSSProperties} title={`${cards.length} cópias`}>
      <div className="ui-keystack__front">
        {/* de trás para a frente, para a frente ficar por cima */}
        {shown
          .map((c, i) => ({ c, i }))
          .reverse()
          .map(({ c, i }) => (
            <div key={i} className={i === 0 ? "ui-keystack__card" : "ui-keystack__card ui-keystack__card--back"} style={{ "--ks-i": i } as React.CSSProperties} aria-hidden={i === 0 ? undefined : true}>
              <KeyCard {...c} compact={compact} />
            </div>
          ))}
      </div>
    </div>
  );
}
