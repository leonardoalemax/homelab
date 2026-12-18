import { Suspense } from "react";
import { GamesList } from "@/components/GamesList";

export default function JogosPage() {
  return (
    <Suspense>
      <GamesList mode="colecao" />
    </Suspense>
  );
}
