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
    id: "nintendo",
    label: "Nintendo",
    store: "Nintendo eShop",
    accountPlatform: "Nintendo",
    match: () => location.hostname === "ec.nintendo.com",
    hint: "Abra o Histórico de compras (Minha conta → Histórico de compras) e espere a lista carregar.",
    autoCollect: false,
    onResponse(url, data, st) {
      if (/transaction|purchase|history/i.test(url) && deep.arrays(data, ["title", "name"]).length) {
        st.listUrl = url;
        st.lastData = data;
      }
      st.profile.name ||= deep.find(data, /^(nickname|nick_name)$/i);
      st.profile.avatar ||= deep.find(data, /^(mii_?image_?url|thumbnail_?url|avatar_?url)$/i, isURL);
    },
    ready: (st) => Boolean(st.listUrl),
    async collect(st, fetchAll) {
      if (!st.listUrl) throw new Error(this.hint);
      // paginação por offset/limit, se a URL tiver; senão usa só o que a página carregou
      const first = new URL(st.listUrl);
      const total = Number(deep.find(st.lastData, /^(total|total_count|totalCount)$/, () => true) ?? st.lastData?.total);
      const limit = Number(first.searchParams.get("limit") || 0);
      let pages = [st.lastData];
      if (limit && first.searchParams.has("offset")) {
        const urls = [];
        const max = Number.isFinite(total) && total > 0 ? total : limit * 50;
        for (let off = 0; off < max; off += limit) {
          const u = new URL(first);
          u.searchParams.set("offset", String(off));
          urls.push(u.href);
        }
        pages = [];
        for (const u of urls) {
          const [p] = await fetchAll([u]);
          const items = deep.arrays(p, ["title", "name"]).flat();
          if (!items.length) break;
          pages.push(p);
        }
      }
      st.rawItems = pages.flatMap((p) => deep.arrays(p, ["title", "name"]).flat());
      const seen = new Set();
      const out = [];
      for (const it of st.rawItems) {
        const kind = String(it.content_type || it.contentType || it.type || "");
        // DLC, pacotes de itens, pontos, assinatura do Online: fora
        if (/aoc|dlc|add.?on|consumable|ticket|point|subscription|membership|nso|bundle_item/i.test(kind)) continue;
        if (/^(nintendo switch online|my nintendo|nintendo eshop card)/i.test(it.title || it.name || "")) continue;
        const title = cleanTitle(it.title || it.name);
        if (!title || seen.has(title.toLowerCase())) continue;
        seen.add(title.toLowerCase());
        const device = String(it.device_type || it.deviceType || it.platform || "");
        const platforms = [/bee|switch ?2/i.test(device) || /switch 2 edition/i.test(title) ? "Switch 2" : "Switch"];
        const raw = it.amount?.raw_value ?? it.amount?.rawValue ?? it.price?.raw_value;
        let modality = "Licença";
        if (DEMO_RE.test(title) || /demo/i.test(kind)) modality = "Demo";
        else if (raw !== undefined && Number(raw) === 0) modality = "Free to play";
        out.push({ title, platforms, modality, cover_url: it.image_url || it.imageUrl || it.icon_url || "" });
      }
      return out;
    },
  },
];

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
