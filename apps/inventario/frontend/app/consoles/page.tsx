"use client";

import { EntityTable } from "@/components/EntityTable";
import { fmtDate, type Console } from "@/lib/api";

export default function ConsolesPage() {
  return (
    <EntityTable<Console>
      resource="consoles"
      image={(c) => c.image_url}
      columns={[
        { label: "Nome do console", render: (c) => c.name },
        { label: "Dispositivo", render: (c) => c.device },
        { label: "Número de série", render: (c) => c.serial || "—" },
        { label: "Usuários", render: (c) => c.console_users.join(", ") || "—" },
        { label: "Contas vinculadas", render: (c) => c.accounts.join(", ") },
        { label: "Cartões virtuais", render: (c) => (c.shares_virtual_cards ? "Sim" : "Não") },
        { label: "Última atualização", render: (c) => fmtDate(c.last_update) },
      ]}
    />
  );
}
