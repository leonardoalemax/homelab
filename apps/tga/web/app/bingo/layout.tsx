"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const tabs = [
  { href: "/bingo/cartelas", label: "Minhas cartelas" },
  { href: "/bingo/regras", label: "Regras" },
];

export default function BingoLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <>
      <div className="subnav" role="tablist" aria-label="Bingo">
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
