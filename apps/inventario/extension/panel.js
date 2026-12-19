// Janela flutuante de sync. Recebe as respostas observadas pelo hook.js, monta
// a lista de jogos, compara com o inventário e envia para a API.
/* global INVENTARIO_SOURCES, inventarioNorm */
(() => {
  const source = INVENTARIO_SOURCES.find((s) => s.match());
  if (!source || window.top !== window) return;

  const st = { profile: {}, games: null, existing: null, accounts: [], busy: false, error: "", result: null };
  const bg = (type, extra = {}) =>
    new Promise((resolve, reject) =>
      chrome.runtime.sendMessage({ type, ...extra }, (r) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        r?.ok ? resolve(r.data) : reject(new Error(r?.error || "sem resposta da extensão"));
      }),
    );

  // ---- ponte com o hook (world MAIN) ----
  let reqId = 0;
  const pending = new Map();
  const fetchAll = (urls, headers) =>
    new Promise((resolve, reject) => {
      const id = ++reqId;
      pending.set(id, { resolve, reject });
      window.postMessage({ __inventario: "fetch-all", id, urls, headers }, location.origin);
    });
  // Xbox: pede ao hook (world MAIN) os dados do cache do app
  const snapshot = () =>
    new Promise((resolve, reject) => {
      const id = ++reqId;
      pending.set(id, { resolve, reject });
      window.postMessage({ __inventario: "xbox-snapshot", id }, location.origin);
    });
  window.addEventListener("message", (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m || !m.__inventario) return;
    if (m.__inventario === "xbox-snapshot-result" && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error)) : p.resolve(m.snapshot);
      return;
    }
    if (m.__inventario === "response") {
      source.onResponse(m.url, m.data, st);
      if (source.ready?.(st) && !st.games && !st.busy) collect();
      render();
    } else if (m.__inventario === "fetch-all-result" && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error)) : p.resolve(m.pages);
    }
  });

  // ---- UI (shadow DOM pra não brigar com o CSS da página) ----
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;";
  const root = host.attachShadow({ mode: "open" });
  document.documentElement.appendChild(host);
  const prefs = { minimized: false };
  const storeKey = `account:${source.id}`;

  root.innerHTML = `<style>
    :host { all: initial; }
    .box { width: 360px; max-height: 70vh; display: flex; flex-direction: column; font: 13px/1.45 system-ui, sans-serif;
      color: #e6e8ee; background: #14161b; border: 1px solid #2c313c; border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.45); }
    header { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-bottom: 1px solid #2c313c; cursor: default; }
    header b { flex: 1; font-size: 13px; }
    header button { background: none; border: 0; color: #9aa3b2; cursor: pointer; font-size: 15px; padding: 0 4px; }
    .body { padding: 10px 12px; overflow-y: auto; }
    .min .body, .min footer { display: none; }
    label { display: block; color: #9aa3b2; font-size: 11px; margin-bottom: 3px; }
    select, input[type=text] { width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 6px; border: 1px solid #2c313c; background: #1c1f26; color: inherit; font: inherit; }
    .row { margin-bottom: 10px; }
    .muted { color: #9aa3b2; } .err { color: #ff7a7a; } .ok { color: #5fd38d; }
    details { margin: 6px 0; } summary { cursor: pointer; }
    ul { list-style: none; margin: 6px 0 0; padding: 0; max-height: 220px; overflow-y: auto; }
    li { display: flex; gap: 6px; align-items: center; padding: 2px 0; }
    li img { width: 22px; height: 22px; border-radius: 4px; object-fit: cover; flex: none; }
    li span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tag { font-size: 10px; color: #9aa3b2; border: 1px solid #2c313c; border-radius: 4px; padding: 0 4px; }
    footer { display: flex; gap: 8px; padding: 10px 12px; border-top: 1px solid #2c313c; }
    footer button { flex: 1; padding: 8px; border-radius: 6px; border: 1px solid #2c313c; background: #1c1f26; color: inherit; cursor: pointer; font: inherit; }
    footer button.primary { background: #4f7cff; border-color: #4f7cff; color: #fff; font-weight: 600; }
    footer button:disabled { opacity: .5; cursor: default; }
    a { color: #8fb0ff; }
  </style><div class="box"><header><b></b><button data-act="min" title="Minimizar">–</button><button data-act="close" title="Fechar">×</button></header>
  <div class="body"></div><footer></footer></div>`;
  const box = root.querySelector(".box");
  const body = root.querySelector(".body");
  const footer = root.querySelector("footer");
  root.querySelector("header b").textContent = `Inventário · ${source.label}`;

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // ---- dados ----
  let configured = false;
  let selectedAccount = "";

  async function init() {
    try {
      configured = (await bg("status")).configured;
      if (configured) {
        st.accounts = (await bg("accounts")).filter((a) => !a.platform || a.platform === source.accountPlatform);
        selectedAccount = (await chrome.storage.local.get(storeKey))[storeKey] || "";
      }
    } catch (e) {
      st.error = e.message;
    }
    render();
    if (configured && source.autoCollect) collect();
    if (configured && source.poll) waitReady();
  }

  // fontes sem respostas para observar (Xbox): olha o cache a cada 2s até o
  // perfil carregar (o site é uma SPA: a pessoa pode navegar até o perfil)
  async function waitReady() {
    try {
      if (!st.games && !st.busy && (await source.poll(st, snapshot))) return collect();
    } catch {}
    render();
    if (!st.games) setTimeout(waitReady, 2000);
  }

  async function collect() {
    st.busy = true;
    st.error = "";
    st.result = null;
    render();
    try {
      st.warning = "";
      st.games = await source.collect(st, fetchAll, snapshot);
      const existing = await bg("games", { store: source.store });
      st.existing = new Map(existing.map((g) => [inventarioNorm(g.title), g]));
      st.checked = new Set(st.games.filter((g) => !g.skip).map((g) => g.title));
    } catch (e) {
      st.error = e.message;
    }
    st.busy = false;
    render();
  }

  function account() {
    if (selectedAccount === "__new") return (st.newAcc ?? st.profile.name ?? "").trim();
    return selectedAccount || guessAccount();
  }
  function guessAccount() {
    const n = (st.profile.name || "").toLowerCase();
    return st.accounts.find((a) => a.name.toLowerCase() === n)?.name || "";
  }

  // classifica cada jogo em relação ao inventário e à conta escolhida
  function classify() {
    const acc = account();
    const groups = { novo: [], conta: [], igual: [] };
    groups.skip = [];
    for (const g of st.games || []) {
      if (g.skip) {
        groups.skip.push(g);
        continue;
      }
      const ex = st.existing?.get(inventarioNorm(g.title));
      if (!ex) groups.novo.push(g);
      else if (!acc || !(ex.accounts || []).includes(acc) || g.platforms.some((p) => !(ex.platforms || []).includes(p))) groups.conta.push(g);
      else groups.igual.push(g);
    }
    return groups;
  }

  async function sync() {
    const acc = account();
    if (!acc) {
      st.error = "Escolha a conta do inventário.";
      return render();
    }
    const groups = classify();
    const games = [...groups.novo, ...groups.conta].filter((g) => st.checked.has(g.title));
    st.busy = true;
    st.error = "";
    st.notes = [];
    render();
    try {
      const isNew = !st.accounts.some((a) => a.name === acc);
      const res = await bg("import", {
        payload: {
          store: source.store,
          account: acc,
          account_platform: source.accountPlatform,
          avatar_url: isNew && st.profile.avatar ? st.profile.avatar : "",
          games,
        },
      });
      st.result = res;
      if (source.afterSync) st.notes = await source.afterSync(st, acc, bg);
      await chrome.storage.local.set({ [storeKey]: acc });
      selectedAccount = acc;
      if (isNew) st.accounts = (await bg("accounts")).filter((a) => !a.platform || a.platform === source.accountPlatform);
      const existing = await bg("games", { store: source.store });
      st.existing = new Map(existing.map((g) => [inventarioNorm(g.title), g]));
    } catch (e) {
      st.error = e.message;
    }
    st.busy = false;
    render();
  }

  // ---- render ----
  function list(items, checkable) {
    return `<ul>${items
      .map(
        (g) => `<li>${checkable ? `<input type="checkbox" data-title="${esc(g.title)}" ${st.checked.has(g.title) ? "checked" : ""}>` : ""}
        ${g.cover_url ? `<img src="${esc(g.cover_url)}" alt="">` : ""}<span title="${esc(g.title)}">${esc(g.title)}</span>
        <span class="tag">${esc(g.platforms.join("/"))}</span>${g.modality !== "Licença" ? `<span class="tag">${esc(g.modality)}</span>` : ""}</li>`,
      )
      .join("")}</ul>`;
  }

  function render() {
    box.classList.toggle("min", prefs.minimized);
    if (!configured) {
      body.innerHTML = `<p>Configure a URL e a chave da API do inventário para sincronizar.</p>${st.error ? `<p class="err">${esc(st.error)}</p>` : ""}`;
      footer.innerHTML = `<button class="primary" data-act="options">Configurar</button>`;
      return;
    }
    const guess = guessAccount();
    const sel = selectedAccount || guess || (st.profile.name ? "__new" : "");
    const accOptions = st.accounts.map((a) => `<option value="${esc(a.name)}" ${sel === a.name ? "selected" : ""}>${esc(a.name)}</option>`).join("");
    let html = `<div class="row"><label>Conta no inventário</label><select id="acc"><option value="">— escolha —</option>${accOptions}
      <option value="__new" ${sel === "__new" ? "selected" : ""}>Nova conta…</option></select>
      ${sel === "__new" ? `<input type="text" id="newacc" placeholder="nome da conta" value="${esc(st.newAcc ?? st.profile.name ?? "")}" style="margin-top:6px">` : ""}
      ${st.profile.name ? `<div class="muted" style="margin-top:4px">Logado como <b>${esc(st.profile.name)}</b></div>` : ""}</div>`;
    if (sel && sel !== selectedAccount) selectedAccount = sel;

    if (st.busy) html += `<p class="muted">Trabalhando…</p>`;
    else if (!st.games) html += `<p class="muted">${esc(source.hint)}</p>`;
    if (st.error) html += `<p class="err">${esc(st.error)}</p>`;
    if (st.result) {
      const r = st.result.result;
      html += `<p class="ok">Sincronizado: ${r.created.length} novos, ${r.updated} atualizados em <b>${esc(r.account)}</b>.${
        st.result.ttb_sync_started ? " Buscando os tempos no IGDB…" : ""
      }</p>`;
      for (const n of st.notes || []) html += `<p class="ok">${esc(n)}</p>`;
    }
    if (st.games && !st.busy) {
      const g = classify();
      html += `<p>${st.games.length - g.skip.length} jogos na ${esc(source.label)}.</p>`;
      if (st.warning) html += `<p class="err">${esc(st.warning)}</p>`;
      if (g.novo.length) html += `<details open><summary><b>${g.novo.length}</b> novos no inventário</summary>${list(g.novo, true)}</details>`;
      if (g.conta.length) html += `<details ${g.novo.length ? "" : "open"}><summary><b>${g.conta.length}</b> já cadastrados — ganham esta conta/console</summary>${list(g.conta, true)}</details>`;
      if (g.skip.length) html += `<details><summary class="muted">${g.skip.length} apps ignorados (Netflix, YouTube…)</summary>${list(g.skip, false)}</details>`;
      if (g.igual.length) html += `<details><summary class="muted">${g.igual.length} já em dia</summary>${list(g.igual, false)}</details>`;
    }
    body.innerHTML = html;

    const n = st.games ? [...classify().novo, ...classify().conta].filter((g) => st.checked.has(g.title)).length : 0;
    // com afterSync (Xbox) o botão vale mesmo sem jogo novo: manda as conquistas e o Game Pass
    const canSync = n || (source.afterSync && st.games);
    footer.innerHTML = `<button data-act="collect" ${st.busy ? "disabled" : ""}>${st.games ? "Recarregar" : "Ler biblioteca"}</button>
      <button class="primary" data-act="sync" ${st.busy || !canSync ? "disabled" : ""}>Sincronizar${n ? ` ${n}` : ""}</button>`;
  }

  root.addEventListener("click", (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (act === "min") (prefs.minimized = !prefs.minimized), render();
    if (act === "close") host.remove();
    if (act === "options") bg("openOptions").catch(() => {});
    if (act === "collect") collect();
    if (act === "sync") sync();
  });
  root.addEventListener("change", (ev) => {
    if (ev.target.id === "acc") {
      selectedAccount = ev.target.value;
      render();
    } else if (ev.target.dataset?.title) {
      ev.target.checked ? st.checked.add(ev.target.dataset.title) : st.checked.delete(ev.target.dataset.title);
      const btn = footer.querySelector("[data-act=sync]");
      const n = [...classify().novo, ...classify().conta].filter((g) => st.checked.has(g.title)).length;
      btn.textContent = `Sincronizar${n ? ` ${n}` : ""}`;
      btn.disabled = !n && !source.afterSync;
    }
  });
  root.addEventListener("input", (ev) => {
    if (ev.target.id === "newacc") {
      st.newAcc = ev.target.value;
      const btn = footer.querySelector("[data-act=sync]");
      if (btn) btn.disabled = !ev.target.value.trim() || st.busy;
    }
  });

  init();
})();
