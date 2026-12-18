"use client";

import { useParams } from "next/navigation";
import { EntityForm } from "@/components/EntityForm";

export default function Edit() {
  const { id } = useParams<{ id: string }>();
  return <EntityForm resource="subscriptions" id={id} />;
}
