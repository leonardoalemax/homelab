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
        return { title, platforms: [g.platform].filter(Boolean), modality, cover_url: g.image?.url || "", skip: APP_RE.test(title) ? "app" : undefined };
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
    // isso do cache do app (não há respostas JSON para observar).
    id: "xbox",
    label: "Xbox",
    store: "Microsoft Store",
    accountPlatform: "Xbox",
    match: () => location.hostname === "play.xbox.com",
    hint: "Abra o seu perfil (foto no canto → Perfil, ou play.xbox.com/user/<gamertag>) e espere a lista de conquistas carregar.",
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
      return Boolean(p && snap.progress && snap.progress.targetXuid === p.xuid);
    },
    async collect(st, _fetchAll, snapshot) {
      const snap = await snapshot();
      const p = snap.person;
      if (!p || !snap.progress) throw new Error(this.hint);
      if (snap.progress.targetXuid !== p.xuid) throw new Error("Esta página é o perfil de outra pessoa: abra o seu.");
      if (snap.progress.hasMoreTitles) st.warning = "O Xbox ainda não mandou todos os jogos: role a lista de conquistas até o fim e clique em Recarregar.";
      st.xbox = snap;
      return snap.progress.rows.map((r) => ({
        title: cleanTitle(r.titleName),
        platforms: [xboxPlatform(r, snap.devices[r.titleId])],
        modality: DEMO_RE.test(r.titleName) ? "Demo" : "Licença",
        cover_url: (r.artUrl || "").replace(/^http:/, "https:"),
        skip: APP_RE.test(cleanTitle(r.titleName)) ? "app" : undefined,
      }));
    },
    // Depois da biblioteca: conquistas (em lotes) e Game Pass.
    async afterSync(st, account, bg) {
      const snap = st.xbox;
      if (!snap) return [];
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
        notes.push(`Game Pass ${plan}: renova em ${e.endDate ? new Date(e.endDate).toLocaleDateString("pt-BR", { timeZone: "UTC" }) : "?"}.`);
      }
      return notes;
    },
  },
];

// Game Pass por productId (o perfil só traz o id do produto da assinatura)
const XBOX_PASS_PLANS = { CFQ7TTC0KGQ8: "Ultimate" };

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
