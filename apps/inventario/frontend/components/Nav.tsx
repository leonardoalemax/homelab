"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/jogos", label: "Jogos" },
  { href: "/contas", label: "Contas" },
  { href: "/consoles", label: "Consoles" },
  { href: "/assinaturas", label: "Assinaturas" },
];

export function Nav() {
  const path = usePathname();
  return (
    <header className="nav">
      <strong className="brand">Inventário</strong>
      <nav>
        {LINKS.map((l) => {
          const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
          return (
            <Link key={l.href} href={l.href} className={active ? "active" : ""}>
              {l.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
