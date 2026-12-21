export type Game = {
  id: number;
  title: string;
  cover_url: string | null;
  type: string;
  modality: string;
  store: string;
  platforms: string[];
  hours_to_beat: number | null;
  installed: boolean;
  finished: boolean;
  abandoned: boolean;
  backlog: boolean;
  igdb_id: number | null;
  /** jogo único (titles) desta cópia: página /jogo/{title_id} */
  title_id: number | null;
  igdb_name: string | null;
  igdb_url: string | null;
  igdb_cover_url: string | null;
  release_date: string | null;
  /** data de saída do Game Pass (só cópias "Game Pass" que estão saindo) */
  gamepass_leaving_at: string | null;
  accounts: string[];
  notes: string;
  /** veio de um sync automático (os syncs atualizam e removem); falso = cadastrada à mão */
  auto_sync: boolean;
  /** ids na loja de origem (psn:CUSA…, psnp:UP…, ms:9N…, steam:570), gravados pelos syncs */
  external_ids: string[];
  updated_at: string;
};

export type Account = {
  id: number;
  name: string;
  platform: string;
  email: string;
  notes: string;
  is_primary: boolean;
  avatar_url: string | null;
};

export type Console = {
  id: number;
  name: string;
  image_url: string | null;
  device: string;
  serial: string;
  console_users: string[];
  accounts: string[];
  shares_virtual_cards: boolean;
  last_update: string | null;
};

export type Subscription = {
  id: number;
  account: string;
  image_url: string | null;
  service: string;
  plan: string;
  expires_at: string | null;
  auto_renew: boolean;
  cancel_deadline: string | null;
  price: number | null;
  period: string;
};

export type StatRow = {
  label: string;
  games: number;
  finished: number;
  remaining: number;
  hours_remaining: number;
  remaining_without_hours: number;
  installed: number;
  abandoned: number;
};

export type Stats = {
  total: StatRow;
  finished_pct: number;
  by_platform: StatRow[];
  by_modality: StatRow[];
  by_account: StatRow[];
  /** tamanho da coleção inteira */
  collection: number;
  /** jogos da coleção fora do backlog (fora de todas as contas acima) */
  not_in_backlog: number;
};

export type Meta = Record<string, string[]>;

/** Resumo de troféus de uma conta da PSN (GET /api/trophies). */
export type TrophyAccount = {
  account: string;
  account_id: string;
  avatar_url: string | null;
  trophy_level: number;
  progress: number;
  tier: number;
  platinum: number;
  gold: number;
  silver: number;
  bronze: number;
  games: number;
  synced_at: string;
};

/** Um jogo com troféus de uma conta. */
export type TrophyTitle = {
  account: string;
  np_communication_id: string;
  name: string;
  icon_url: string | null;
  platforms: string[];
  progress: number;
  defined_platinum: number;
  defined_gold: number;
  defined_silver: number;
  defined_bronze: number;
  earned_platinum: number;
  earned_gold: number;
  earned_silver: number;
  earned_bronze: number;
  last_updated: string | null;  /** jogo único (titles) ligado; null = sem ligação */
  title_ref: number | null;
  title_manual: boolean;
};

export type Trophies = { accounts: TrophyAccount[]; titles: TrophyTitle[] };

/** Resumo de conquistas de uma conta Steam (GET /api/achievements). */
export type AchievementAccount = {
  account: string;
  steam_id: string;
  avatar_url: string | null;
  steam_level: number;
  achievements: number;
  perfect_games: number;
  games: number;
  synced_at: string;
};

export type AchievementTitle = {
  account: string;
  app_id: number;
  name: string;
  icon_url: string | null;
  achieved: number;
  total: number;
  playtime_minutes: number;
  last_unlocked: string | null;  /** jogo único (titles) ligado; null = sem ligação */
  title_ref: number | null;
  title_manual: boolean;
};

export type Achievements = { accounts: AchievementAccount[]; titles: AchievementTitle[] };

/** Conquistas do Xbox (GET /api/xbox-achievements), mandadas pela extensão do Chrome. */
export type XboxAccount = {
  account: string;
  xuid: string;
  avatar_url: string | null;
  gamerscore: number;
  achievements: number;
  perfect_games: number;
  games: number;
  synced_at: string;
};

export type XboxTitle = {
  account: string;
  title_id: string;
  name: string;
  icon_url: string | null;
  platforms: string[];
  achieved: number;
  total: number;
  gamerscore: number;
  gamerscore_total: number;
  progress: number;
  last_played: string | null;
  recent_rank: number | null;  /** jogo único (titles) ligado; null = sem ligação */
  title_ref: number | null;
  title_manual: boolean;
};

export type XboxAchievements = { accounts: XboxAccount[]; titles: XboxTitle[] };

/** Jogo único (tabela titles): dados do IGDB em cache. */
export type Title = {
  id: number;
  igdb_id: number;
  name: string;
  url: string | null;
  cover_url: string | null;
  release_date: string | null;
  platforms: string[];
  parent_id: number | null;
  hours: number | null;
  hours_from_parent: boolean;
  fetched_at: string | null;
};

/** GET /api/titles/{id}: o título, as cópias da coleção e os troféus ligados. */
export type TitleDetail = {
  title: Title;
  copies: Game[];
  psn: TrophyTitle[];
  steam: AchievementTitle[];
  xbox: XboxTitle[];
};

/** Jogo de troféus/conquistas de uma conta (GET /api/trophy-links), para ligar à mão. */
export type TrophyLink = {
  platform: "psn" | "steam" | "xbox";
  account: string;
  key: string;
  name: string;
  icon_url: string | null;
  title_ref: number | null;
  title_manual: boolean;
};

export type Resource = "games" | "accounts" | "consoles" | "subscriptions";

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  // URL absoluta pela origin: se a página foi aberta como usuario:senha@host, um
  // fetch relativo herdaria as credenciais da URL e o navegador recusaria.
  const res = await fetch(`${window.location.origin}/api/${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
    cache: "no-store",
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as T;
}

export const save = <T,>(resource: Resource, id: number | null, data: unknown) =>
  api<T>(id ? `${resource}/${id}` : resource, {
    method: id ? "PUT" : "POST",
    body: JSON.stringify(data),
  });

export const patch = <T,>(resource: Resource, id: number, data: unknown) =>
  api<T>(`${resource}/${id}`, { method: "PATCH", body: JSON.stringify(data) });

export const remove = (resource: Resource, id: number) =>
  api<void>(`${resource}/${id}`, { method: "DELETE" });

const hoursFmt = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const fmtHours = (h: number | null | undefined) => (h == null ? "—" : `${hoursFmt.format(h)} h`);

export const fmtDate = (iso: string | null, withTime = true) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", {
        dateStyle: "short",
        ...(withTime ? { timeStyle: "short" } : {}),
        timeZone: "America/Sao_Paulo",
      })
    : "—";

export const fmtMoney = (v: number | null) =>
  v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const daysUntil = (iso: string | null) =>
  iso ? Math.floor((new Date(iso).getTime() - Date.now()) / 86_400_000) : null;

/** Jogo do catálogo do Game Pass (GET /api/gamepass). */
export type GamePassGame = {
  product_id: string;
  name: string;
  cover_url: string | null;
  store_url: string;
  pc: boolean;
  console: boolean;
  /** só para a lista "Saindo em breve"; null = TBD */
  leaving_at: string | null;
  /** cópia "Game Pass" na coleção */
  game_id: number | null;
  /** cópia comprada (Licença…) do mesmo jogo, se houver */
  owned_id: number | null;
  first_seen_at: string;
};

export type GamePassCatalog = {
  games: GamePassGame[];
  subscription: Subscription | null;
  synced_at: string | null;
};

export type GamePassSync = {
  running: boolean;
  started_at: string | null;
  finished_at: string | null;
  games: number;
  leaving: number;
  library: { account: string; plan: string; added: string[]; removed: string[] } | null;
  error?: string;
};

/** Data só do dia (colunas DATE vêm como meia-noite UTC). */
export const fmtDay = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : "—";

/** Texto "minificado" das buscas (igual ao searchKey da API): sem acento, minúsculo, especiais viram espaço. */
export const searchKey = (t: string) =>
  t
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Fonte de jogo e a ligação dela com o IGDB (GET /api/igdb-links). */
export type IgdbSourceRow = {
  source: "games" | "psn" | "steam" | "xbox";
  /** loja da cópia, ou "Troféus PSN", "Conquistas Steam"… */
  source_label: string;
  account: string;
  /** id da linha na fonte: cópia, NPWR…, app id da Steam, title id do Xbox */
  key: string;
  /** ids do jogo na loja/plataforma: psn:CUSA…, psnp:UP…, ms:9N…, steam:570 */
  source_ids: string[];
  name: string;
  image_url: string | null;
  platforms: string[];
  /** ligação escolhida à mão (a automática não mexe) */
  manual: boolean;
  title_id: number | null;
  igdb_id: number | null;
  igdb_name: string | null;
  igdb_cover_url: string | null;
  igdb_url: string | null;
  igdb_release_date: string | null;
};

export type IgdbSources = {
  rows: IgdbSourceRow[];
  counts: Record<IgdbSourceRow["source"], { total: number; linked: number }>;
};
