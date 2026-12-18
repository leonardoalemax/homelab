"use client";

import { EntityTable } from "@/components/EntityTable";
import { daysUntil, fmtDate, fmtMoney, type Subscription } from "@/lib/api";

export default function AssinaturasPage() {
  return (
    <EntityTable<Subscription>
      resource="subscriptions"
      image={(s) => s.image_url}
      columns={[
        { label: "Serviço", render: (s) => s.service },
        { label: "Conta", render: (s) => s.account },
        { label: "Plano", render: (s) => s.plan },
        { label: "Vence em", render: (s) => fmtDate(s.expires_at) },
        {
          label: "Dias até vencer",
          className: "num",
          render: (s) => {
            const d = daysUntil(s.expires_at);
            return <span className={d != null && d < 0 ? "bad" : d != null && d < 30 ? "warn" : ""}>{d ?? "—"}</span>;
          },
        },
        { label: "Renovação automática", render: (s) => (s.auto_renew ? "Sim" : "Não") },
        { label: "Prazo pra desativar", render: (s) => fmtDate(s.cancel_deadline) },
        { label: "Valor", className: "num", render: (s) => fmtMoney(s.price) },
        { label: "Período", render: (s) => s.period },
      ]}
    />
  );
}
