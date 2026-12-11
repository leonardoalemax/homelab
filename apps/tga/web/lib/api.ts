export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    credentials: "same-origin",
    headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* corpo vazio */
  }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error ?? `Erro ${res.status}`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export type User = { id: number; username: string; role: "user" | "admin"; mustChangePassword?: boolean };

export type Nominee = { id: number; name: string };
export type Pick = { heartId: number | null; predictId: number | null };
export type Category = {
  id: number;
  name: string;
  weight: number;
  winnerId: number | null;
  nominees: Nominee[];
  pick: Pick;
};
export type BolaoData = { locked: boolean; active: boolean; categories: Category[] };

export type RankingEntry = {
  position: number;
  username: string;
  points: number;
  heartHits: number;
  predictHits: number;
  picks: number;
};
export type RankingData = {
  decided: number;
  total: number;
  maxPoints: number;
  bonusCategories: { name: string; weight: number }[];
  heartPoints: number;
  predictPoints: number;
  entries: RankingEntry[];
};

export function errMsg(e: unknown) {
  return e instanceof Error ? e.message : "Erro";
}

// ---------- bingo ----------
export type BingoItem = { position: number; label: string; description?: string; icon?: string; happened: boolean };
export type BingoCard = {
  id: number;
  code: string; // uuid público

  userId: number;
  username: string;
  name: string;
  status: "pendente" | "ativa";
  createdAt: string;
  paidAt: string | null;
  byAdmin: boolean;
  items: BingoItem[];
  marked: number;
  lines: string[];
};
export type MyBingo = {
  canRequest: boolean;
  reason: string;
  paymentInfo: string;
  started: boolean;
  cards: BingoCard[];
};
