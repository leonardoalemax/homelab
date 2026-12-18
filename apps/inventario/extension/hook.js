// Roda no contexto da página (world MAIN): observa as respostas JSON que a
// própria página recebe (fetch e XHR) e repassa para o painel. Também busca a
// biblioteca inteira da PSN quando o painel pede, usando os cookies da sessão.
(() => {
  if (window.__inventarioHook) return;
  window.__inventarioHook = true;

  const ORIGIN = location.origin;
  const watched = (url) => /web\.np\.playstation\.com\/api\/graphql|savanna\.srv\.nintendo\.net\/graphql/.test(url);
  const emit = (url, data) => window.postMessage({ __inventario: "response", url: String(url), data }, ORIGIN);

  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const res = await origFetch.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (watched(url)) res.clone().json().then((d) => emit(url, d), () => {});
    } catch {}
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__inventarioUrl = new URL(url, location.href).href;
    return origOpen.apply(this, arguments);
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    if (watched(this.__inventarioUrl || "")) {
      this.addEventListener("load", () => {
        try {
          const d = this.responseType === "json" ? this.response : JSON.parse(this.responseText);
          emit(this.__inventarioUrl, d);
        } catch {}
      });
    }
    return origSend.apply(this, arguments);
  };

  // Pedidos do painel: buscar todas as páginas de uma URL já vista.
  window.addEventListener("message", async (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m || m.__inventario !== "fetch-all") return;
    try {
      const pages = [];
      for (const url of m.urls) {
        const r = await origFetch(url, { credentials: "include", headers: m.headers || {} });
        if (!r.ok) throw new Error(`HTTP ${r.status} em ${new URL(url).pathname}`);
        pages.push(await r.json());
      }
      window.postMessage({ __inventario: "fetch-all-result", id: m.id, pages }, ORIGIN);
    } catch (e) {
      window.postMessage({ __inventario: "fetch-all-result", id: m.id, error: String(e.message || e) }, ORIGIN);
    }
  });
})();
