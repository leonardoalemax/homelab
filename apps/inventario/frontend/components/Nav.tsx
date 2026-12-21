"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { listHref } from "@/lib/listQuery";
import { Logo, ThemeToggle } from "@/ui";

const LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/backlog", label: "Backlog" },
  { href: "/jogos", label: "Coleção" },
  { href: "/trofeus", label: "Troféus" },
  { href: "/gamepass", label: "Game Pass" },
  { href: "/igdb", label: "IGDB" },
  { href: "/contas", label: "Contas" },
  { href: "/consoles", label: "Consoles" },
  { href: "/assinaturas", label: "Assinaturas" },
];

export function Nav() {
  const path = usePathname();
  const router = useRouter();

  // Vindo de outra página, abre a lista com os últimos filtros usados.
  // Já estando na lista, o clique a limpa.
  function open(e: React.MouseEvent, href: string) {
    if (href === "/" || path === href || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    router.push(listHref(href));
  }
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" aria-label="Inventário: início">
          <Logo size={30} />
        </Link>
        <nav className="topnav" aria-label="Seções">
          {LINKS.map((l) => {
            const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
            return (
              <Link key={l.href} href={l.href} aria-current={active ? "page" : undefined} onClick={(e) => open(e, l.href)}>
                {l.label}
              </Link>
            );
          })}
        </nav>
        <span className="topbar-spacer" />
        <ThemeToggle />
      </div>
    </header>
  );
}
