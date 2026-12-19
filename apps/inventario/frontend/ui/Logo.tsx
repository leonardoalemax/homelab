/** Marca: dois cartões de jogo, o da frente com um check. */
export function LogoMark({ size = 32, title }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} className="ui-logo__mark">
      <path d="M33 6h15l8 8v31a5 5 0 0 1-5 5H33a5 5 0 0 1-5-5V11a5 5 0 0 1 5-5z" fill="var(--ps)" />
      <path d="M13 14h17l8 8v32a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5V19a5 5 0 0 1 5-5z" fill="var(--nin)" />
      <path d="M13 17.5h13" stroke="#fff" strokeOpacity="0.55" strokeWidth="2.5" strokeDasharray="2 2" />
      <path d="M15 39l6 6 10-11" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Marca + logotipo “inventário” (Space Grotesk, acento do á na cor de destaque). */
export function Logo({ size = 32, wordmark = true }: { size?: number; wordmark?: boolean }) {
  return (
    <span className="ui-logo" style={{ fontSize: size * 0.72 }}>
      <LogoMark size={size} title={wordmark ? undefined : "Inventário"} />
      {wordmark ? (
        <span className="ui-logo__word">
          invent<span className="ui-logo__accent">á</span>rio
        </span>
      ) : null}
    </span>
  );
}
