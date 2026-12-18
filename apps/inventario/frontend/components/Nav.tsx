"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { listHref } from "@/lib/listQuery";

const LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/backlog", label: "Backlog" },
  { href: "/jogos", label: "Coleção" },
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
    <header className="nav">
      <strong className="brand">Inventário</strong>
      <nav>
        {LINKS.map((l) => {
          const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
          return (
            <Link key={l.href} href={l.href} className={active ? "active" : ""} onClick={(e) => open(e, l.href)}>
              {l.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
