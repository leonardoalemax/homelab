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

  // Xbox (play.xbox.com): o app não expõe as respostas como fetch da página
  // (busca por um worker); os dados ficam no cache do React Query. Achamos o
  // QueryClient pela árvore do React e lemos as consultas do perfil.
  let queryClient = null;
  function findQueryClient() {
    if (queryClient) return queryClient;
    const els = [document.documentElement, document.body, ...document.querySelectorAll("body > *, body > * > *")];
    let fiber = null;
    for (const el of els) {
      const k = el && Object.keys(el).find((k) => k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$"));
      if (k) {
        fiber = el[k];
        break;
      }
    }
    const stack = fiber ? [fiber.stateNode?.current || fiber] : [];
    for (let n = 0; stack.length && n < 300000; n++) {
      const f = stack.pop();
      const c = f.memoizedProps?.client;
      if (c && typeof c.getQueryCache === "function") return (queryClient = c);
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
    return null;
  }
  function xboxSnapshot() {
    const qc = findQueryClient();
    if (!qc) return { error: "a página do Xbox ainda não carregou" };
    const all = qc.getQueryCache().getAll();
    const data = (test) => all.find((q) => test(q.queryKey) && q.state.status === "success")?.state.data;
    const k = (key) => JSON.stringify(key);
    const person = data((q) => q[0] === "user" && q[1] === "active" && /"people","person"\]$/.test(k(q)));
    const progress = data((q) => /"gameProgressFull"/.test(k(q)));
    const ents = data((q) => /"bulkEntitlements"/.test(k(q)));
    const history = data((q) => q[0] === "user" && q[1] === "active" && /userTitleHistoryWithAchievementsProgress/.test(k(q)));
    // a lista completa de jogos só carrega quando a seção de conquistas aparece:
    // rola a página até o fim para o app buscá-la (o painel pergunta de novo em 2s)
    if (person && !progress && location.pathname.startsWith("/user")) {
      document.querySelectorAll("body *").forEach((el) => {
        if (el.scrollHeight > el.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
      });
      window.scrollTo(0, document.documentElement.scrollHeight);
    }
    // biblioteca (play.xbox.com/library): o catálogo "owned" são os jogos
    // comprados; nome, arte e plataformas vêm dos itens montados da biblioteca
    const catalogs = data((q) => q[0] === "user" && /"resolveCatalogs"\]$/.test(k(q)));
    const owned = catalogs?.find((c) => c.id === "owned");
    const products = {};
    for (const q of all) {
      if (!/"assembledItems"|"fullLibrarySnapshotSource"/.test(k(q.queryKey)) || !Array.isArray(q.state.data)) continue;
      for (const it of q.state.data) {
        const b = it?.basicProductInfo;
        if (!b || products[it.productId]) continue;
        const arts = Object.values(b.keyArts || {});
        const art = arts.find((a) => a.imagePurpose === 2) || arts[0];
        products[it.productId] = { title: b.title, art: art?.uri, platforms: Object.keys(b.skuPackages || {}) };
      }
    }
    // só os campos que a extensão usa (sem tokens nem o resto do estado do app)
    return {
      owned: owned && {
        total: owned.totalCount,
        ids: (owned.previewEntries || []).map((e) => e.productId),
        products,
      },
      person: person && {
        xuid: person.xuid,
        gamertag: person.gamertag?.uniqueGamertag || person.gamertag?.base,
        gamerscore: person.gamerscore,
        gamerpicUrl: person.gamerpicUrl,
      },
      progress: progress && {
        targetXuid: progress.targetXuid,
        hasMoreTitles: progress.hasMoreTitles,
        rows: progress.rows.map((r) => ({
          titleId: r.titleId,
          titleName: r.titleName,
          achievementsEarned: r.achievementsEarned,
          achievementsTotal: r.achievementsTotal,
          gamerscoreEarned: r.gamerscoreEarned,
          gamerscoreTotal: r.gamerscoreTotal,
          completionPercent: r.completionPercent,
          lastPlayed: r.lastPlayed,
          artUrl: r.titleArt?.url,
          productId: r.navigation?.productId,
          achievementsVersion: r.navigation?.titleAchievements?.achievementsVersion,
        })),
      },
      devices: Object.fromEntries((history?.titleInfos || []).map((t) => [t.titleId, t.devices])),
      entitlements: ents ? Object.values(ents.entitlements || {}).map(({ productId, status, endDate, autoRenew, isTrial }) => ({ productId, status, endDate, autoRenew, isTrial })) : [],
    };
  }

  // Conta Microsoft (account.microsoft.com/billing/orders): o histórico de
  // pedidos dos últimos 7 anos, página a página (continuationToken), com a
  // sessão da página. Só os campos do item saem daqui (nada de endereço,
  // pagamento ou nota fiscal).
  async function msOrders() {
    const base =
      "/billing/orders/list?period=SevenYears&orderTypeFilter=All&filterChangeCount=1&isInD365Orders=true&isPiDetailsRequired=false&timeZoneOffsetMinutes=" +
      new Date().getTimezoneOffset();
    const items = [];
    let token = null;
    for (let page = 0; page < 200; page++) {
      const r = await origFetch(base + (token ? "&continuationToken=" + encodeURIComponent(token) : ""), {
        credentials: "include",
        headers: { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" },
      });
      if (!r.ok) throw new Error(`HTTP ${r.status} no histórico de pedidos`);
      const j = await r.json();
      for (const o of j.orders || [])
        for (const it of o.items || [])
          items.push({
            date: o.localSubmittedDate,
            title: it.localTitle,
            type: it.itemTypeName,
            subscription: Boolean(it.isSubscription) || /subscription/i.test(it.itemTypeName || ""),
            productId: it.productId,
            state: it.itemState,
            canceled: Boolean(it.isCanceled),
            price: it.totalListPrice,
            link: it.productOrParentLink,
            logo: it.logoLink,
          });
      token = j.continuationToken;
      if (!token) break;
    }
    return items;
  }

  // Pedidos do painel: buscar todas as páginas de uma URL já vista.
  window.addEventListener("message", async (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m) return;
    if (m.__inventario === "xbox-snapshot") {
      let res;
      try {
        res = { snapshot: xboxSnapshot() };
      } catch (e) {
        res = { error: String(e.message || e) };
      }
      window.postMessage({ __inventario: "xbox-snapshot-result", id: m.id, ...res }, ORIGIN);
      return;
    }
    if (m.__inventario === "ms-orders") {
      let res;
      try {
        res = { items: await msOrders() };
      } catch (e) {
        res = { error: String(e.message || e) };
      }
      window.postMessage({ __inventario: "ms-orders-result", id: m.id, ...res }, ORIGIN);
      return;
    }
    if (m.__inventario !== "fetch-all") return;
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
