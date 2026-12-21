// Adaptadores por site: o que observar nas respostas da página e como montar a
// lista de jogos para POST /api/import/library.
/* global window */

const deep = {
  // primeiro valor string de uma chave (busca em profundidade)
  find(obj, keyRe, test = () => true, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 8) return undefined;
    for (const [k, v] of Object.entries(obj)) {
      if (keyRe.test(k) && typeof v === "string" && v && test(v)) return v;
    }
    for (const v of Object.values(obj)) {
      const r = deep.find(v, keyRe, test, depth + 1);
      if (r !== undefined) return r;
    }
    return undefined;
  },
  // todos os arrays de objetos que têm um campo de título
  arrays(obj, titleKeys, out = [], depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 8) return out;
    if (Array.isArray(obj)) {
      if (obj.length && obj.every((x) => x && typeof x === "object" && titleKeys.some((k) => typeof x[k] === "string"))) out.push(obj);
      else obj.forEach((v) => deep.arrays(v, titleKeys, out, depth + 1));
      return out;
    }
    Object.values(obj).forEach((v) => deep.arrays(v, titleKeys, out, depth + 1));
    return out;
  },
};
const isURL = (v) => /^https?:\/\//.test(v);
const cleanTitle = (t) => String(t).replace(/[™®©]/g, "").replace(/\s+/g, " ").trim();
const DEMO_RE = /\b(demo|trial|beta|alpha|server slam|test ?play|teaser)\b/i;
// apps de mídia e utilitários que aparecem na biblioteca da PSN mas não são jogos
const APP_RE =
  /^(netflix|youtube( tv)?|spotify|plex|hbo max|max|disney\+|crunchyroll|twitch|amazon prime video|prime video|popcornflix|watchespn|media player|live events viewer|playstation ?now|share ?factory( studio)?|apple tv|globoplay|pluto tv|tubi|paramount\+|star\+|deezer|vudu|hulu|mubi)$|artbook|^the art of /i;

const PSN_FALLBACK_URL =
  "https://web.np.playstation.com/api/graphql/v1/op?operationName=getPurchasedGameList" +
  "&variables=" + encodeURIComponent(JSON.stringify({ isActive: true, platform: ["ps4", "ps5"], size: 24, start: 0, sortBy: "ACTIVE_DATE", sortDirection: "desc" })) +
  "&extensions=" + encodeURIComponent(JSON.stringify({ persistedQuery: { version: 1, sha256Hash: "827a423f6a8ddca4107ac01395af2ec0eafd8396fc7fa204aaf9b7ed2eefa168" } }));

window.INVENTARIO_SOURCES = [
  {
    id: "psn",
    label: "PSN",
    store: "PlayStation Store",
    accountPlatform: "PSN",
    match: () => location.hostname === "library.playstation.com",
    hint: "Abra a aba “Purchased” da Game Library.",
    autoCollect: true,
    onResponse(url, data, st) {
      if (url.includes("getPurchasedGameList")) st.listUrl = url;
      st.profile.name ||= deep.find(data, /^onlineId$/);
      st.profile.avatar ||= deep.find(data, /avatar/i, isURL);
    },
    async collect(st, fetchAll) {
      const pageUrl = (start) => {
        const u = new URL(st.listUrl || PSN_FALLBACK_URL);
        const v = JSON.parse(u.searchParams.get("variables") || "{}");
        Object.assign(v, { size: 200, start, isActive: true, platform: ["ps4", "ps5"] });
        u.searchParams.set("variables", JSON.stringify(v));
        return u.href;
      };
      const games = [];
      for (let start = 0, guard = 0; guard < 20; guard++) {
        const [page] = await fetchAll([pageUrl(start)], { "content-type": "application/json" });
        const r = page?.data?.purchasedTitlesRetrieve;
        if (!r) throw new Error(page?.errors?.[0]?.message || "resposta inesperada da PSN (faça login de novo?)");
        games.push(...r.games);
        if (r.pageInfo?.isLast || !r.games.length) break;
        start += r.games.length;
      }
      return games.map((g) => {
        const title = cleanTitle(g.name);
        let modality = "Licença";
        if (/DEMO|TRIAL/i.test(g.entitlementId || "") || DEMO_RE.test(title)) modality = "Demo";
        else if (g.membership && g.membership !== "NONE") modality = "PS Plus";
        return {
          title,
          platforms: [g.platform].filter(Boolean),
          modality,
          cover_url: g.image?.url || "",
          external_ids: psnExternalIds(g),
          skip: APP_RE.test(title) ? "app" : undefined,
        };
      });
    },
  },
  {
    // Cartões de jogo virtuais (accounts.nintendo.com/portal/vgcs): a página
    // pede todos os cartões de uma vez (getVgcsVgcs, limit 300) na GraphQL
    // da Nintendo; a extensão só lê essa resposta.
    id: "nintendo",
    label: "Nintendo",
    store: "Nintendo eShop",
    accountPlatform: "Nintendo",
    match: () => location.hostname === "accounts.nintendo.com" && location.pathname.startsWith("/portal/vgcs"),
    hint: "Esperando a lista de cartões de jogo virtuais carregar… (se não vier, recarregue a página)",
    autoCollect: false,
    onResponse(url, data, st) {
      const v = data?.data?.account?.vgc?.vgcViewsV2;
      if (v?.views) {
        st.views = v.views;
        st.total = v.offsetInfo?.total;
        st.listUrl = url;
      }
      // apelido e avatar ficam no cabeçalho da página
      const btn = document.querySelector('header [role="button"].user, header .user[aria-label]');
      if (btn) {
        st.profile.name ||= (btn.getAttribute("aria-label") || btn.innerText).trim();
        st.profile.avatar ||= btn.querySelector('img[src*="cdn-mii"]')?.src;
      }
    },
    ready: (st) => Boolean(st.views),
    async collect(st) {
      if (!st.views) throw new Error(this.hint);
      const seen = new Set();
      const out = [];
      for (const v of st.views) {
        const title = cleanTitle(v.applicationName || "");
        if (!title || seen.has(title.toLowerCase())) continue;
        seen.add(title.toLowerCase());
        const sw2 = v.apparentPlatform === "OUNCE" || /switch 2 edition/i.test(title);
        out.push({
          title,
          platforms: [sw2 ? "Switch 2" : "Switch"],
          modality: DEMO_RE.test(title) ? "Demo" : "Licença",
          cover_url: (v.icon?.upgradedIconUrl || v.icon?.url || "").replace("${size}", "256"),
          skip: APP_RE.test(title) ? "app" : undefined,
        });
      }
      if (st.total && st.total > st.views.length) st.warning = `A página trouxe ${st.views.length} de ${st.total} cartões; role a lista e recarregue.`;
      return out;
    },
  },
  {
    // Xbox (play.xbox.com/user/<gamertag>): o perfil traz todos os jogos já
    // jogados com conquistas e gamerscore, e o Game Pass da conta. O hook.js lê
    // isso do cache do app (não há respostas JSON para observar). Jogar não é
    // ter: a coleção (jogos comprados) vem do adaptador "xbox-orders".
    // Duas páginas: no perfil, conquistas e Game Pass (nenhum jogo vai para a
    // biblioteca); na biblioteca (/library?catalog=owned), os jogos comprados.
    id: "xbox",
    label: "Xbox",
    get libraryless() {
      return !xboxLibraryPage();
    },
    get prune() {
      return xboxLibraryPage();
    },
    summary: (st) =>
      xboxLibraryPage()
        ? `${st.games.length} jogos comprados na biblioteca do Xbox.`
        : `${st.xbox.progress.rows.filter((r) => r.achievementsTotal > 0).length} jogos com conquistas · gamerscore ${Number(
        st.xbox.person.gamerscore || 0,
      ).toLocaleString("pt-BR")}. Os jogos comprados vêm do histórico de pedidos da conta Microsoft.`,
    store: "Xbox Store",
    accountPlatform: "Xbox",
    match: () => location.hostname === "play.xbox.com",
    get hint() {
      return xboxLibraryPage()
        ? "Esperando a biblioteca carregar (Biblioteca → Meus jogos → De propriedade)…"
        : "Conquistas: abra o seu perfil (foto no canto → Perfil). Jogos comprados: Biblioteca → Meus jogos → De propriedade.";
    },
    autoCollect: false,
    onResponse() {},
    // pronto quando o perfil do usuário logado já está no cache
    async poll(st, snapshot) {
      const snap = await snapshot();
      const p = snap.person;
      if (p) {
        st.profile.name ||= p.gamertag;
        st.profile.avatar ||= p.gamerpicUrl;
      }
      if (xboxLibraryPage()) return Boolean(p && snap.owned && snap.owned.ids.every((id) => snap.owned.products[id]));
      return Boolean(p && snap.progress && snap.progress.targetXuid === p.xuid);
    },
    async collect(st, _fetchAll, snapshot) {
      const snap = await snapshot();
      if (xboxLibraryPage()) {
        if (!snap.owned) throw new Error(this.hint);
        if (snap.owned.ids.length < snap.owned.total) st.warning = `O Xbox mostrou ${snap.owned.ids.length} de ${snap.owned.total} jogos comprados: role a lista até o fim e clique em Recarregar.`;
        return snap.owned.ids
          .map((id) => snap.owned.products[id] && { ...snap.owned.products[id], productId: id })
          .filter(Boolean)
          .map((g) => ({
            title: cleanTitle(msTitle(g.title)),
            platforms: g.platforms.some((x) => /xbox/i.test(x)) || !g.platforms.length ? ["Xbox Series X|S"] : ["PC"],
            modality: DEMO_RE.test(g.title) ? "Demo" : "Licença",
            cover_url: (g.art || "").replace(/^http:/, "https:"),
            external_ids: g.productId ? [`ms:${g.productId}`] : [],
            skip: APP_RE.test(cleanTitle(g.title)) ? "app" : undefined,
          }));
      }
      const p = snap.person;
      if (!p || !snap.progress) throw new Error(this.hint);
      if (snap.progress.targetXuid !== p.xuid) throw new Error("Esta página é o perfil de outra pessoa: abra o seu.");
      if (snap.progress.hasMoreTitles) st.warning = "O Xbox ainda não mandou todos os jogos: role a lista de conquistas até o fim e clique em Recarregar.";
      st.xbox = snap;
      return [];
    },
    // Depois da biblioteca: conquistas (em lotes) e Game Pass. Nas duas
    // páginas, no fim, a API atualiza o catálogo do Game Pass (e, com a
    // assinatura ativa, põe os jogos do plano na biblioteca como "Game Pass").
    async afterSync(st, account, bg) {
      const snap = st.xbox;
      if (!snap || xboxLibraryPage()) return [await gamePassSync(bg)];
      const started = new Date().toISOString();
      const rows = snap.progress.rows.filter((r) => r.achievementsTotal > 0 || r.gamerscoreTotal > 0);
      const titles = rows.map((r, rank) => ({
        rank,
        title_id: String(r.titleId),
        name: cleanTitle(r.titleName),
        icon_url: (r.artUrl || "").replace(/^http:/, "https:"),
        platforms: [xboxPlatform(r, snap.devices[r.titleId])],
        achieved: r.achievementsEarned || 0,
        total: r.achievementsTotal || 0,
        gamerscore: r.gamerscoreEarned || 0,
        gamerscore_total: r.gamerscoreTotal || 0,
        progress: Math.round(r.completionPercent || 0),
        last_played: r.lastPlayed ? new Date(r.lastPlayed).toISOString() : null,
        product_id: r.productId || "",
      }));
      const BATCH = 100;
      for (let i = 0; i === 0 || i < titles.length; i += BATCH) {
        await bg("xboxAchievements", {
          payload: {
            account,
            xuid: snap.person.xuid,
            avatar_url: i === 0 ? snap.person.gamerpicUrl || "" : "",
            gamerscore: i === 0 ? snap.person.gamerscore : undefined,
            started_at: started,
            final: i + BATCH >= titles.length,
            titles: titles.slice(i, i + BATCH),
          },
        });
      }
      const notes = [`${titles.length} jogos com conquistas enviados (gamerscore ${Number(snap.person.gamerscore || 0).toLocaleString("pt-BR")}).`];
      for (const e of snap.entitlements.filter((e) => e.status === "Active")) {
        const plan = XBOX_PASS_PLANS[e.productId];
        if (!plan) continue;
        await bg("subscription", {
          payload: { account, service: "Xbox Game Pass", plan: plan + (e.isTrial ? " (teste)" : ""), expires_at: e.endDate || null, auto_renew: Boolean(e.autoRenew) },
        });
        notes.push(`${XBOX_PASS_NAMES[plan]}: ${e.autoRenew ? "renova" : "vence"} em ${e.endDate ? new Date(e.endDate).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : "?"}.`);
      }
      notes.push(await gamePassSync(bg));
      return notes;
    },
  },
  {
    // Conta Microsoft (account.microsoft.com/billing/orders): o histórico de
    // pedidos é a lista de jogos comprados (loja do console, do PC e códigos
    // resgatados), dos últimos 7 anos. Também dá o preço do Game Pass.
    id: "xbox-orders",
    label: "Microsoft Store",
    prune: true,
    store: "Xbox Store",
    accountPlatform: "Xbox",
    match: () => location.hostname === "account.microsoft.com" && location.pathname.startsWith("/billing/orders"),
    hint: "Lendo o histórico de pedidos (últimos 7 anos)…",
    autoCollect: false,
    onResponse() {},
    poll: async () => true,
    async collect(st, _fetchAll, _snapshot, request) {
      const items = await request("ms-orders");
      st.orders = items;
      const seen = new Set();
      const games = [];
      for (const it of items) {
        if (it.subscription || !/^(game|software|app|bundle)/i.test(it.type || "") || /game pass/i.test(it.title || "")) continue;
        if (it.canceled || /cancel|refund|reembols|failed|falh/i.test(it.state || "")) continue;
        const key = it.productId || it.title;
        if (seen.has(key)) continue;
        seen.add(key);
        const title = cleanTitle(msTitle(it.title));
        games.push({
          title,
          platforms: [/windows|\(pc\)|\bpc\b/i.test(it.title) ? "PC" : "Xbox Series X|S"],
          modality: DEMO_RE.test(it.title) ? "Demo" : "Licença",
          cover_url: it.logo ? it.logo.replace(/^http:/, "https:").replace(/\?.*$/, "") : "",
          external_ids: it.productId ? [`ms:${it.productId}`] : [],
          skip: APP_RE.test(title) || it.type === "App" ? "app" : undefined,
        });
      }
      return games;
    },
    // preço e período do Game Pass pela última cobrança (validade e renovação
    // vêm do perfil em play.xbox.com)
    async afterSync(st, account, bg) {
      const last = (st.orders || []).find((it) => it.subscription && /game pass/i.test(it.title) && !it.canceled && /complet|conclu/i.test(it.state || ""));
      if (!last) return [];
      const plan = XBOX_PASS_PLANS[last.productId] || last.title.replace(/^(xbox |pc )?game pass\s*/i, "") || last.title;
      const price = Number(String(last.price || "").replace(/[^\d,.]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", "."));
      await bg("subscription", { payload: { account, service: "Xbox Game Pass", plan, ...(price ? { price, period: "1 mês" } : {}) } });
      return [`${last.title}: ${last.price} por mês (última cobrança em ${last.date}).`];
    },
  },
];

const xboxLibraryPage = () => location.pathname.startsWith("/library");

// ids da PS Store do jogo: title id (CUSA/PPSA, também vem na URL da capa) e
// o produto (UP0001-CUSA12345_00-…). A API usa para ligar ao IGDB e aos troféus.
function psnExternalIds(g) {
  const out = [];
  const tid = (g.titleId || "").match(/^(CUSA|PPSA)\d{5}/) || (g.image?.url || "").match(/\b(CUSA|PPSA)\d{5}(?=_\d\d)/);
  if (tid) out.push(`psn:${tid[0]}`);
  if (/^[A-Z]{2}\d{4}-/.test(g.productId || "")) out.push(`psnp:${g.productId}`);
  return out;
}

// dispara o sync do catálogo do Game Pass na API (roda em segundo plano lá)
async function gamePassSync(bg) {
  try {
    await bg("gamepass");
    return "Catálogo do Game Pass sendo atualizado no inventário (os jogos do plano entram na biblioteca como “Game Pass”).";
  } catch (e) {
    return /rodando/.test(e.message) ? "O catálogo do Game Pass já está sendo atualizado." : `Game Pass: ${e.message}`;
  }
}

// Game Pass por productId
const XBOX_PASS_PLANS = { CFQ7TTC0KGQ8: "PC", CFQ7TTC0KHS0: "Ultimate", CFQ7TTC0K5DJ: "Essential", CFQ7TTC0P85B: "Premium" };
const XBOX_PASS_NAMES = { PC: "PC Game Pass", Ultimate: "Game Pass Ultimate", Essential: "Game Pass Essential", Premium: "Game Pass Premium" };
// "Minecraft for Windows", "Minecraft Legends - Windows", "DOOM Eternal Standard Edition (PC)"
const msTitle = (t) =>
  String(t || "")
    .replace(/\s*[-–]\s*(windows( 10)?|pc)$/i, "")
    .replace(/\s*\((pc|windows( 10)?)\)$/i, "")
    .replace(/\s+for windows( 10)?$/i, "")
    .replace(/\s+standard edition$/i, "");

// devices do title hub: 0 = console Xbox, 4 = PC (só vem para os ~20 jogos recentes).
// Conquistas versão 1 são da era do Xbox 360.
function xboxPlatform(row, devices) {
  if (row.achievementsVersion === 1) return "Xbox 360";
  if (devices && devices.length && devices.includes(4) && !devices.includes(0)) return "PC";
  return "Xbox Series X|S";
}

// mesma ideia do normTitle do backend (só para a prévia de novos/existentes)
window.inventarioNorm = (t) =>
  cleanTitle(t)
    .replace(/\s*[-–—:]?\s*nintendo switch( 2)? edition\s*$/i, "")
    .replace(/\s*[-–—:(]?\s*(ps4\s*(&|and|e)\s*ps5|ps5\s*(&|and|e)\s*ps4|ps4|ps5|for nintendo switch|nintendo switch)\s*\)?\s*$/i, "")
    .replace(/\s*[-–—:]?\s*(digital\s+)?(deluxe|standard|ultimate|gold|premium|complete|game of the year|goty|special|launch|digital)\s+edition\s*$/i, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
