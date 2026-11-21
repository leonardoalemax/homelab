"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const tabs = [
  { href: "/admin/bolao/vencedores", label: "Vencedores" },
  { href: "/admin/bolao/categorias", label: "Categorias" },
];

export default function AdminBolaoLayout({ children }: { children: React.ReactNode }) {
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
