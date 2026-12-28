import type { DiscoveredListing } from "./types";

const HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-IN,en;q=0.9",
};

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "your", "into",
  "pack", "size", "free", "new", "best", "all", "skin", "face", "care",
  "buy", "online", "price", "product", "shop", "ml", "gm", "g",
  "oz", "of", "in", "to", "a", "an", "on", "by", "or",
]);

interface Provider {
  store: string;
  currency: string;
  search: (q: string) => string;
  isProductPath: (path: string) => boolean;
  base: string;
}

const PROVIDERS: Record<string, Provider> = {
  flipkart: {
    store: "Flipkart",
    currency: "INR",
    search: (q) => `https://www.flipkart.com/search?q=${encodeURIComponent(q)}`,
    isProductPath: (p) => p.includes("/p/itm"),
    base: "https://www.flipkart.com",
  },
  healthkart: {
    store: "HealthKart",
    currency: "INR",
    search: (q) => `https://www.healthkart.com/search?query=${encodeURIComponent(q)}`,
    isProductPath: (p) => /\/(sv|pk)\/[^/]+\/(SP|PA)-\d+/.test(p),
    base: "https://www.healthkart.com",
  },
  cultbeauty: {
    store: "Cult Beauty",
    currency: "GBP",
    search: (q) => `https://www.cultbeauty.co.uk/search?q=${encodeURIComponent(q)}`,
    isProductPath: (p) => /^\/p\/[^/]+\/\d+\/?$/.test(p),
    base: "https://www.cultbeauty.co.uk",
  },
  lookfantastic: {
    store: "Lookfantastic",
    currency: "GBP",
    search: (q) => `https://www.lookfantastic.com/search?q=${encodeURIComponent(q)}`,
    isProductPath: (p) => /^\/p\/[^/]+\/\d+\/?$/.test(p),
    base: "https://www.lookfantastic.com",
  },
  skinstore: {
    store: "SkinStore",
    currency: "USD",
    search: (q) => `https://www.skinstore.com/search?q=${encodeURIComponent(q)}`,
    isProductPath: (p) => /^\/p\/[^/]+\/\d+\/?$/.test(p),
    base: "https://www.skinstore.com",
  },
};

export function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

export function cleanUrl(raw: string, base?: string): string {
  try {
    const u = new URL(raw, base);
    return `${u.origin}${u.pathname}`;
  } catch {
    return "";
  }
}

export function deriveKeywords(productName: string): string[] {
  const tokens = productName.toLowerCase().match(/[a-zA-Z0-9%]+/g) ?? [];
  return [...new Set(tokens.filter((t) => t.length > 2 && !STOPWORDS.has(t)))].slice(0, 8);
}

export function buildSearchQuery(productName: string, keywords?: string[]): string {
  const tokens = (productName.toLowerCase().match(/[a-zA-Z0-9%]+/g) ?? []).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t),
  );
  const words = tokens.length ? tokens : keywords ?? [];
  return words.length ? words.slice(0, 9).join(" ") : productName.trim();
}

function extractHrefs(html: string): Array<{ href: string; text: string }> {
  const out: Array<{ href: string; text: string }> = [];
  const anchorRe = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html)) !== null && out.length < 4000) {
    const href = decodeEntities(m[1] ?? m[2] ?? m[3] ?? "");
    const text = decodeEntities((m[4] ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    out.push({ href, text });
  }
  return out;
}

async function fetchHtml(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(12000) });
    if (!res.ok) return null;
    return (await res.text()).slice(0, 1_800_000);
  } catch {
    return null;
  }
}

async function searchProvider(key: string, query: string, maxUrls = 12): Promise<DiscoveredListing[]> {
  const p = PROVIDERS[key];
  const html = await fetchHtml(p.search(query));
  if (!html) return [];

  const found: DiscoveredListing[] = [];
  const seen = new Set<string>();
  for (const a of extractHrefs(html)) {
    let path: string;
    try {
      path = new URL(a.href, p.base).pathname;
    } catch {
      continue;
    }
    if (!p.isProductPath(path)) continue;
    const full = cleanUrl(a.href, p.base);
    if (!full || seen.has(full)) continue;
    seen.add(full);
    found.push({
      url: full,
      store: p.store,
      title_hint: a.text.slice(0, 180),
      currency: p.currency,
      provider: key,
    });
    if (found.length >= maxUrls) break;
  }
  return found;
}

export async function searchShopifyStore(domain: string, query: string, maxUrls = 8): Promise<DiscoveredListing[]> {
  const clean = domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const url = `https://${clean}/search/suggest.json?q=${encodeURIComponent(query)}&resources[type]=product&resources[limit]=${maxUrls}`;
  try {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
    if (!res.ok) return [];
    const data = (await res.json()) as { resources?: { results?: { products?: Array<{ url?: string; title?: string }> } } };
    const products = data.resources?.results?.products ?? [];
    return products
      .filter((p) => typeof p.url === "string" && p.url.length > 5)
      .map((p) => ({
        url: cleanUrl(String(p.url), `https://${clean}`),
        store: clean,
        title_hint: String(p.title ?? "").slice(0, 180),
        currency: "",
        provider: "shopify",
      }));
  } catch {
    return [];
  }
}

export function relevance(listing: DiscoveredListing, tokens: string[]): number {
  if (!tokens.length) return 1;
  const haystack = `${listing.title_hint} ${new URL(listing.url).pathname}`.toLowerCase();
  return tokens.reduce((sum, t) => sum + (haystack.includes(t) ? 1 : 0), 0);
}

export async function discoverProductUrls(
  productName: string,
  keywords?: string[],
  currency = "INR",
  maxUrls = 10,
  shopifyDomains: string[] = [],
): Promise<{ listings: DiscoveredListing[]; query: string }> {
  const words = keywords ?? deriveKeywords(productName);
  const query = buildSearchQuery(productName, words);
  const cur = (currency || "INR").toUpperCase();

  const providerKeys: Record<string, string[]> = {
    INR: ["flipkart", "healthkart"],
    GBP: ["cultbeauty", "lookfantastic"],
    USD: ["skinstore", "lookfantastic"],
  };
  const keys = providerKeys[cur] ?? ["flipkart", "healthkart", "cultbeauty"];

  const results = await Promise.all(keys.map((k) => searchProvider(k, query, 12)));
  const candidates = results.flat();
  for (const domain of shopifyDomains) {
    candidates.push(...(await searchShopifyStore(domain, query, 8)));
  }

  const unique = new Map<string, DiscoveredListing>();
  for (const item of candidates) {
    if (!item.url.startsWith("http")) continue;
    const prev = unique.get(item.url);
    if (!prev || relevance(item, words) > relevance(prev, words)) unique.set(item.url, item);
  }

  const ranked = [...unique.values()].sort((a, b) => relevance(b, words) - relevance(a, words));
  const minRelevance = words.length ? Math.max(1, Math.round(words.length * 0.4)) : 1;
  const selected: DiscoveredListing[] = [];
  const perStore = new Map<string, number>();
  const cap = Math.max(3, Math.floor(maxUrls / 2));
  for (const item of ranked) {
    if (relevance(item, words) < minRelevance) continue;
    if ((perStore.get(item.store) ?? 0) >= cap) continue;
    selected.push(item);
    perStore.set(item.store, (perStore.get(item.store) ?? 0) + 1);
    if (selected.length >= maxUrls) break;
  }
  return { listings: selected, query };
}
