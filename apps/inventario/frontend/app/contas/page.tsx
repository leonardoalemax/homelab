"use client";

import { EntityTable } from "@/components/EntityTable";
import type { Account } from "@/lib/api";

export default function ContasPage() {
  return (
    <EntityTable<Account>
      resource="accounts"
      image={(a) => a.avatar_url}
      columns={[
        { label: "Conta", render: (a) => a.name },
        { label: "Plataforma", render: (a) => a.platform },
        { label: "E-mail", render: (a) => a.email },
        { label: "Observação", render: (a) => a.notes },
        { label: "Principal", render: (a) => (a.is_primary ? "Sim" : "") },
      ]}
    />
  );
}
