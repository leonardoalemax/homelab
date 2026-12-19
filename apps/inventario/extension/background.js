// Fala com a API do inventário (fora da página, sem CORS) usando a URL e a
// chave salvas nas opções da extensão.

async function config() {
  const { apiUrl = "", apiKey = "" } = await chrome.storage.sync.get(["apiUrl", "apiKey"]);
  return { apiUrl: apiUrl.replace(/\/+$/, ""), apiKey };
}

async function call(path, init = {}) {
  const { apiUrl, apiKey } = await config();
  if (!apiUrl || !apiKey) throw new Error("configure a URL e a chave da API (ícone da extensão)");
  const res = await fetch(`${apiUrl}/api/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
  return body;
}

const handlers = {
  async status() {
    const { apiUrl, apiKey } = await config();
    return { configured: Boolean(apiUrl && apiKey), apiUrl };
  },
  accounts: () => call("accounts"),
  games: ({ store }) => call(`games?store=${encodeURIComponent(store)}`),
  import: ({ payload }) => call("import/library", { method: "POST", body: JSON.stringify(payload) }),
  ttb: () => call("sync/ttb"),
  xboxAchievements: ({ payload }) => call("import/xbox-achievements", { method: "POST", body: JSON.stringify(payload) }),
  prune: ({ payload }) => call("import/library/remove", { method: "POST", body: JSON.stringify(payload) }),
  gamepass: () => call("sync/gamepass", { method: "POST" }),
  subscription: ({ payload }) => call("subscriptions/upsert", { method: "POST", body: JSON.stringify(payload) }),
  async openOptions() {
    await chrome.runtime.openOptionsPage();
    return true;
  },
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const h = handlers[msg?.type];
  if (!h) return false;
  h(msg).then(
    (data) => sendResponse({ ok: true, data }),
    (e) => sendResponse({ ok: false, error: String(e.message || e) }),
  );
  return true; // resposta assíncrona
});
