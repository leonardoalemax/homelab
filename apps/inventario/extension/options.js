const $ = (id) => document.getElementById(id);
const msg = (text, cls) => {
  $("msg").textContent = text;
  $("msg").className = cls;
};

chrome.storage.sync.get(["apiUrl", "apiKey"]).then(({ apiUrl = "", apiKey = "" }) => {
  $("apiUrl").value = apiUrl;
  $("apiKey").value = apiKey;
});

$("f").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  let origin;
  try {
    origin = new URL($("apiUrl").value.trim()).origin;
  } catch {
    return msg("URL inválida", "err");
  }
  // permissão só para o host da API (pedida no clique)
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!granted) return msg("Sem permissão para acessar " + origin, "err");
  await chrome.storage.sync.set({ apiUrl: origin, apiKey: $("apiKey").value.trim() });
  try {
    const res = await fetch(`${origin}/api/meta`, { headers: { Authorization: `Bearer ${$("apiKey").value.trim()}` } });
    if (res.status === 401) return msg("Salvo, mas a API recusou a chave (401).", "err");
    if (!res.ok) return msg(`Salvo, mas a API respondeu HTTP ${res.status}.`, "err");
    msg("Salvo e conectado ✔", "ok");
  } catch (e) {
    msg("Salvo, mas não conectou: " + e.message, "err");
  }
});
