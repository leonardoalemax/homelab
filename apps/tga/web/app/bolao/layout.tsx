"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const tabs = [
  { href: "/bolao/palpites", label: "Meus palpites" },
  { href: "/bolao/ranking", label: "Ranking" },
  { href: "/bolao/regras", label: "Regras" },
];

// Subnavegação da área do bolão (o bingo terá a sua própria, em /bingo).
export default function BolaoLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <>
      <div className="subnav" role="tablist" aria-label="Bolão">
        {tabs.map((t) => (
          <Link key={t.href} href={t.href} role="tab" aria-selected={pathname === t.href} className={pathname === t.href ? "on" : undefined}>
            {t.label}
          </Link>
        ))}
      </div>
      {children}
    </>
  );
}
