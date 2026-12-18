import { Suspense } from "react";
import { GamesList } from "@/components/GamesList";

export default function BacklogPage() {
  return (
    <Suspense>
      <GamesList mode="backlog" />
    </Suspense>
  );
}
