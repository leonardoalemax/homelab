"use client";

/** <img> que some quando a URL falha (ex.: links do Drive que exigem login). */
export function Img({ src, className }: { src: string | null | undefined; className?: string }) {
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      className={className}
      onError={(e) => {
        e.currentTarget.style.visibility = "hidden";
      }}
    />
  );
}
