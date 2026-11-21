"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const tabs = [
  { href: "/admin/bingo/eventos", label: "Eventos" },
  { href: "/admin/bingo/cartelas", label: "Cartelas" },
  { href: "/admin/bingo/bingos", label: "Bingos" },
  { href: "/admin/bingo/config", label: "Configurações" },
];

export default function AdminBingoLayout({ children }: { children: React.ReactNode }) {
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
