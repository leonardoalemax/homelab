import type { Resource } from "./api";

export type FieldKind = "text" | "textarea" | "number" | "bool" | "list" | "date" | "url" | "suggest";

export type Field = {
  name: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  /** chave de /api/meta usada para sugestões (suggest/list) */
  options?: string;
  help?: string;
  /** ocupa a linha inteira no grid do formulário */
  wide?: boolean;
  /** passo do input numérico (padrão 0.1) */
  step?: string;
};

export const FIELDS: Record<Resource, Field[]> = {
  games: [
    { name: "title", label: "Título", kind: "text", required: true, wide: true },
    { name: "store", label: "Loja", kind: "suggest", options: "stores", required: true },
    { name: "modality", label: "Modalidade", kind: "suggest", options: "modalities" },
    { name: "type", label: "Tipo", kind: "suggest", options: "types" },
    { name: "hours_to_beat", label: "Tempo pra terminar (h)", kind: "number" },
    { name: "platforms", label: "Console", kind: "list", options: "platforms", wide: true },
    { name: "accounts", label: "Conta", kind: "list", options: "accounts", wide: true },
    { name: "installed", label: "Instalado", kind: "bool" },
    { name: "finished", label: "Terminado", kind: "bool" },
    { name: "abandoned", label: "Abandonado", kind: "bool" },
    { name: "backlog", label: "No backlog (entra no dashboard)", kind: "bool" },
    { name: "cover_url", label: "URL da capa", kind: "url", wide: true },
    {
      name: "igdb_id",
      label: "IGDB id",
      kind: "number",
      step: "1",
      help: "Preenchido pelo sync de tempos ou pelo botão IGDB do backlog, que busca e mostra os candidatos. Também dá pra colar o id aqui (aparece na página do jogo no igdb.com).",
    },
    { name: "notes", label: "Observação", kind: "textarea", wide: true },
    {
      name: "auto_sync",
      label: "Sincronizado automaticamente",
      kind: "bool",
      wide: true,
      help: "Marcado: a cópia veio de um sync (extensão, Steam, Game Pass) e os syncs podem atualizá-la e removê-la. Desmarcado: só você altera, nenhum sync mexe nela (nem o de tempos do IGDB).",
    },
  ],
  accounts: [
    { name: "name", label: "Conta", kind: "text", required: true },
    { name: "platform", label: "Plataforma", kind: "suggest", options: "account_platforms" },
    { name: "email", label: "E-mail", kind: "text", wide: true },
    { name: "is_primary", label: "Conta principal", kind: "bool" },
    { name: "avatar_url", label: "URL da imagem", kind: "url", wide: true },
    { name: "notes", label: "Observação", kind: "textarea", wide: true },
  ],
  consoles: [
    { name: "name", label: "Nome do console", kind: "text", required: true },
    { name: "device", label: "Dispositivo", kind: "suggest", options: "devices" },
    { name: "serial", label: "Número de série", kind: "text" },
    { name: "last_update", label: "Última atualização", kind: "date" },
    { name: "console_users", label: "Usuários no console", kind: "list", wide: true },
    { name: "accounts", label: "Contas vinculadas", kind: "list", options: "accounts", wide: true },
    { name: "shares_virtual_cards", label: "Compartilha cartões virtuais", kind: "bool" },
    { name: "image_url", label: "URL da imagem", kind: "url", wide: true },
  ],
  subscriptions: [
    { name: "service", label: "Serviço", kind: "suggest", options: "services", required: true },
    { name: "account", label: "Conta", kind: "suggest", options: "accounts", required: true },
    { name: "plan", label: "Plano", kind: "text", wide: true },
    { name: "expires_at", label: "Vence em", kind: "date" },
    { name: "cancel_deadline", label: "Prazo pra desativar renovação", kind: "date" },
    { name: "price", label: "Valor (R$)", kind: "number" },
    { name: "period", label: "Período", kind: "text", help: "ex.: 365 dias, 3 meses" },
    { name: "auto_renew", label: "Renovação automática", kind: "bool" },
    { name: "image_url", label: "URL da imagem", kind: "url", wide: true },
  ],
};

export const LABELS: Record<Resource, { one: string; many: string; path: string; novo: string }> = {
  games: { one: "jogo", many: "Jogos", path: "/jogos", novo: "Novo jogo" },
  accounts: { one: "conta", many: "Contas", path: "/contas", novo: "Nova conta" },
  consoles: { one: "console", many: "Consoles", path: "/consoles", novo: "Novo console" },
  subscriptions: { one: "assinatura", many: "Assinaturas", path: "/assinaturas", novo: "Nova assinatura" },
};

export function emptyRecord(resource: Resource): Record<string, unknown> {
  const rec: Record<string, unknown> = {};
  for (const f of FIELDS[resource]) {
    rec[f.name] = f.kind === "bool" ? false : f.kind === "list" ? [] : f.kind === "number" || f.kind === "date" ? null : "";
  }
  if (resource === "games") Object.assign(rec, { type: "Digital", modality: "Licença" });
  return rec;
}
