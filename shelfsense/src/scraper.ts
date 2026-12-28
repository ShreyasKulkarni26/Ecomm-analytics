import { cleanUrl, decodeEntities } from "./discovery";
import type { DiscoveredListing, ProductSnapshot } from "./types";

const HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-IN,en;q=0.9",
};

export function stripHtml(raw: string): string {
  return decodeEntities(raw.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export function parsePrice(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  const m = String(value).trim().match(/(\d[\d,]*(?:\.\d{1,2})?)/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function shortHash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).slice(0, 10);
}

function iterJsonLd(data: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const stack: unknown[] = [data];
  while (stack.length) {
    const node = stack.pop();
    if (Array.isArray(node)) stack.push(...node);
    else if (node && typeof node === "object") {
      const obj = node as Record<string, unknown>;
      out.push(obj);
      if (Array.isArray(obj["@graph"])) stack.push(obj["@graph"]);
      if (Array.isArray(obj.hasVariant)) stack.push(obj.hasVariant);
    }
  }
  return out;
}

function normalizeImages(raw: unknown, baseUrl: string): string[] {
  const urls: string[] = [];
  const visit = (v: unknown): void => {
    if (typeof v === "string" && v.trim()) urls.push(v.trim());
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.url === "string") urls.push(o.url.trim());
      else if (typeof o.contentUrl === "string") urls.push(o.contentUrl.trim());
    }
  };
  visit(raw);
  return [...new Set(urls.map((u) => cleanUrl(u, baseUrl)).filter(Boolean))].slice(0, 10);
}

interface Extracted {
  title: string;
  vendor: string;
  price: number;
  mrp: number | null;
  currency: string;
  in_stock: boolean;
  description_text: string;
  image_urls: string[];
  rating: number | null;
  review_count: number | null;
  sku: string;
  extraction_method: string;
}

function extractJsonLd(html: string, pageUrl: string): Extracted | null {
  const scriptRe = /<script\b[^>]*type\s*=\s*["']?[^"']*ld\+json[^"']*["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptRe.exec(html)) !== null) {
    const raw = m[1].trim();
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    for (const node of iterJsonLd(parsed)) {
      const rawType = node["@type"];
      const types = Array.isArray(rawType) ? rawType.map(String) : [String(rawType ?? "")];
      if (!types.some((t) => ["Product", "ProductGroup", "IndividualProduct"].includes(t))) continue;

      const offersRaw = node.offers;
      let offer: Record<string, unknown> = {};
      if (Array.isArray(offersRaw) && offersRaw.length && offersRaw[0] && typeof offersRaw[0] === "object") {
        offer = offersRaw[0] as Record<string, unknown>;
      } else if (offersRaw && typeof offersRaw === "object") {
        offer = offersRaw as Record<string, unknown>;
      }

      const price = parsePrice(offer.price ?? offer.lowPrice ?? node.price);
      const high = parsePrice(offer.highPrice);
      const mrp = high && price && high > price ? high : null;
      const availability = String(offer.availability ?? "").toLowerCase();
      const inStock = !availability.includes("outofstock") && !availability.includes("discontinued");

      const brandRaw = node.brand;
      const vendor =
        brandRaw && typeof brandRaw === "object" && typeof (brandRaw as Record<string, unknown>).name === "string"
          ? String((brandRaw as Record<string, unknown>).name)
          : typeof brandRaw === "string"
            ? brandRaw
            : "";

      const agg = node.aggregateRating && typeof node.aggregateRating === "object"
        ? (node.aggregateRating as Record<string, unknown>)
        : {};
      const rating = parsePrice(agg.ratingValue);
      const rc = parsePrice(agg.reviewCount ?? agg.ratingCount);

      const title = String(node.name ?? "").trim();
      if (!title || price === null) continue;
      return {
        title,
        vendor,
        price,
        mrp,
        currency: String(offer.priceCurrency ?? ""),
        in_stock: inStock,
        description_text: stripHtml(String(node.description ?? "")),
        image_urls: normalizeImages(node.image, pageUrl),
        rating,
        review_count: rc !== null ? Math.round(rc) : null,
        sku: String(node.sku ?? ""),
        extraction_method: "json_ld",
      };
    }
  }
  return null;
}

function metaContent(html: string, keys: string[]): string {
  for (const key of keys) {
    const re = new RegExp(
      `<meta\\b[^>]*(?:property|name|itemprop)\\s*=\\s*["']${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>`,
      "i",
    );
    const tag = html.match(re)?.[0];
    if (!tag) continue;
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (content) return decodeEntities((content[1] ?? content[2] ?? "").trim());
  }
  return "";
}

function extractOpenGraph(html: string, pageUrl: string): Extracted | null {
  const title =
    metaContent(html, ["og:title", "twitter:title"]) ||
    stripHtml(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const price = parsePrice(metaContent(html, ["product:price:amount", "og:price:amount", "price"]));
  if (!title || price === null) return null;

  const currency = metaContent(html, ["product:price:currency", "og:price:currency"]);
  const description = stripHtml(metaContent(html, ["og:description", "description"]));
  const images: string[] = [];
  const ogImgRe = /<meta\b[^>]*property\s*=\s*["']og:image[^"']*["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = ogImgRe.exec(html)) !== null) {
    const c = m[0].match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const u = c ? cleanUrl(decodeEntities((c[1] ?? c[2] ?? "").trim()), pageUrl) : "";
    if (u && !images.includes(u)) images.push(u);
  }
  const imgRe = /<img\b[^>]*src\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi;
  while ((m = imgRe.exec(html)) !== null && images.length < 10) {
    const src = decodeEntities(m[1] ?? m[2] ?? "");
    if (!/(product|uploads|media|cdn)/i.test(src)) continue;
    const u = cleanUrl(src, pageUrl);
    if (u && !images.includes(u)) images.push(u);
  }
  return {
    title,
    vendor: new URL(pageUrl).hostname,
    price,
    mrp: null,
    currency,
    in_stock: true,
    description_text: description,
    image_urls: images.slice(0, 10),
    rating: null,
    review_count: null,
    sku: "",
    extraction_method: "opengraph_meta",
  };
}

function extractNextData(html: string, pageUrl: string): Extracted | null {
  const m = html.match(/<script\b[^>]*id\s*=\s*["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  let data: unknown;
  try {
    data = JSON.parse(m[1]);
  } catch {
    return null;
  }
  const stack: unknown[] = [data];
  while (stack.length) {
    const node = stack.pop();
    if (Array.isArray(node)) stack.push(...node.slice(0, 30));
    else if (node && typeof node === "object") {
      const o = node as Record<string, unknown>;
      const title = typeof o.title === "string" ? o.title : typeof o.name === "string" ? o.name : "";
      const price = parsePrice(o.price ?? o.sellingPrice ?? o.salePrice);
      if (title.length > 5 && price !== null) {
        const mrpRaw = parsePrice(o.mrp ?? o.compareAtPrice ?? o.originalPrice);
        return {
          title: title.trim(),
          vendor: typeof o.brand === "string" ? o.brand : new URL(pageUrl).hostname,
          price,
          mrp: mrpRaw && mrpRaw > price ? mrpRaw : null,
          currency: String(o.currency ?? ""),
          in_stock: o.inStock !== false,
          description_text: stripHtml(String(o.description ?? "")),
          image_urls: normalizeImages(o.images ?? o.image, pageUrl),
          rating: parsePrice(o.rating),
          review_count: null,
          sku: String(o.sku ?? o.id ?? ""),
          extraction_method: "next_data",
        };
      }
      stack.push(...Object.values(o));
      if (stack.length > 4000) break;
    }
  }
  return null;
}

export function parseProductHtml(
  html: string,
  pageUrl: string,
  storeName: string,
  defaultCurrency = "INR",
  rank = 1,
): ProductSnapshot | null {
  const ex = extractJsonLd(html, pageUrl) ?? extractOpenGraph(html, pageUrl) ?? extractNextData(html, pageUrl);
  if (!ex) return null;

  const discount = ex.mrp && ex.mrp > ex.price ? Math.round(((ex.mrp - ex.price) / ex.mrp) * 1000) / 10 : 0;
  const domain = new URL(pageUrl).hostname;
  const skuSeed = ex.sku || shortHash(pageUrl);
  return {
    sku_id: `${domain}-${skuSeed}`,
    source_store: storeName,
    source_url: pageUrl,
    captured_at: new Date().toISOString().slice(0, 10),
    rank,
    title: ex.title,
    vendor: ex.vendor || storeName,
    product_type: "",
    price: Math.round(ex.price * 100) / 100,
    mrp: ex.mrp ? Math.round(ex.mrp * 100) / 100 : null,
    discount_pct: discount,
    currency: ex.currency || defaultCurrency,
    in_stock: ex.in_stock,
    rating: ex.rating,
    review_count: ex.review_count,
    extraction_method: ex.extraction_method,
    description_text: ex.description_text,
    word_count: ex.description_text.split(/\s+/).filter(Boolean).length,
    image_count: ex.image_urls.length,
    image_urls: ex.image_urls.slice(0, 10),
    tags: [],
    creative_tags: [],
    is_yours: false,
    score: 0,
    directives: { creative: "", title: "", description: "", pricing: "" },
  };
}

export async function scrapeListing(
  listing: DiscoveredListing,
  currency: string,
  rank: number,
): Promise<ProductSnapshot | null> {
  try {
    const res = await fetch(listing.url, { headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(12000) });
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 1_800_000);
    return parseProductHtml(html, listing.url, listing.store, currency || listing.currency || "INR", rank);
  } catch {
    return null;
  }
}
