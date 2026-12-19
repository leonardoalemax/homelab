"use client";

import Link from "next/link";
import { useState } from "react";
import type { Account } from "@/lib/api";

/** Avatar redondo da conta; cai nas iniciais se não houver imagem ou ela falhar. */
export function AccountAvatar({ name, account, href }: { name: string; account?: Account; href?: string }) {
  const [broken, setBroken] = useState(false);
  const src = account?.avatar_url;
  const platform = account?.platform.toLowerCase() ?? "";
  const title = account ? `${name} (${account.platform})` : name;

  const body =
    src && !broken ? (
      <img src={src} alt={name} onError={() => setBroken(true)} />
    ) : (
      <span>{initials(name)}</span>
    );

  const cls = `avatar ${platform.includes("psn") ? "psn" : platform.includes("nintendo") ? "nintendo" : platform.includes("steam") ? "steam" : platform.includes("xbox") ? "xbox" : ""}`;
  return href ? (
    <Link href={href} className={cls} title={title} onClick={(e) => e.stopPropagation()}>
      {body}
    </Link>
  ) : (
    <span className={cls} title={title}>
      {body}
    </span>
  );
}

function initials(name: string) {
  const parts = name.replace(/[_.-]+/g, " ").trim().split(/\s+/);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase();
}
