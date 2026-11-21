"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api, type User } from "@/lib/api";

// Admin: "Usuários" vale para o site todo; cada jogo (bolão, e depois o bingo) tem a sua própria subárea.
const sections = [
  { href: "/admin", label: "Usuários", match: (p: string) => p === "/admin" },
  { href: "/admin/bolao", label: "Bolão", match: (p: string) => p.startsWith("/admin/bolao") },
  { href: "/admin/bingo", label: "Bingo", match: (p: string) => p.startsWith("/admin/bingo") },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [me, setMe] = useState<User | null | undefined>(undefined);

  useEffect(() => {
    api<User>("/me").then(setMe).catch(() => setMe(null));
  }, []);

  if (me === undefined) return <p className="muted">Carregando…</p>;
  if (!me || me.role !== "admin") return <div className="msg err">Acesso restrito a administradores.</div>;

  return (
    <>
      <h1>Admin</h1>
      <div className="tabs">
        {sections.map((s) => (
          <Link key={s.href} href={s.href} className={`tablink ${s.match(pathname) ? "on" : ""}`}>
            {s.label}
          </Link>
        ))}
      </div>
      {children}
    </>
  );
}
