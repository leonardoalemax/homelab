"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, type User } from "@/lib/api";

export default function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);

  // Recarrega a sessão a cada navegação (login/logout mudam a rota).
  useEffect(() => {
    let alive = true;
    api<User>("/me")
      .then((u) => {
        if (!alive) return;
        setUser(u);
        // senha temporária: só sai desta tela depois de criar a nova
        if (u.mustChangePassword && pathname !== "/nova-senha") router.replace("/nova-senha");
      })
      .catch(() => alive && setUser(null));
    return () => {
      alive = false;
    };
  }, [pathname, router]);

  async function logout() {
    await api("/auth/logout", { method: "POST", body: {} }).catch(() => {});
    setUser(null);
    router.push("/");
  }

  const link = (href: string, label: string) => {
    const on = pathname === href || pathname.startsWith(`${href}/`);
    return (
      <Link href={href} className={on ? "active" : undefined}>
        {label}
      </Link>
    );
  };

  return (
    <header className="nav">
      <Link href="/" className="brand">
        <span className="brand-mark">★</span> TGA
      </Link>
      <nav>
        {link("/bolao", "Bolão")}
        {link("/bingo", "Bingo")}
        {link("/resultados", "Resultados")}
        {user?.role === "admin" && link("/admin", "Admin")}
      </nav>
      <div className="who">
        {user ? (
          <>
            <Link href="/perfil" className={pathname === "/perfil" ? "active" : undefined} title="Meu perfil">
              @{user.username}
            </Link>
            <button className="ghost" onClick={logout}>
              Sair
            </button>
          </>
        ) : (
          link("/entrar", "Entrar")
        )}
      </div>
    </header>
  );
}
