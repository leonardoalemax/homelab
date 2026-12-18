"use client";

import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { EntityForm } from "@/components/EntityForm";

function Edit() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  // "+ Novo jogo" a partir do backlog já cria o jogo dentro dele
  const defaults = params.get("backlog") === "true" ? { backlog: true } : undefined;
  return <EntityForm resource="games" id={id} defaults={defaults} />;
}

export default function EditPage() {
  return (
    <Suspense>
      <Edit />
    </Suspense>
  );
}
