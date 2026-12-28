import { applyRuleBasedDirectives, computeBenchmarks, computeScoreBreakdown } from "./analyzer";
import { computeDiff } from "./diff";
import { deriveKeywords, discoverProductUrls } from "./discovery";
import demoSeed from "./demo.json";
import { buildPersonalizedInsight } from "./personalize";
import { scrapeListing } from "./scraper";
import type { DashboardPayload, DiscoveredListing, Env, HistoryRow, ProductSnapshot, UserProfile } from "./types";

const DEMO_ID = "demo-minimalist-vitamin-c";
const MAX_LISTINGS = 10;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function getProfile(db: D1Database, id: string): Promise<UserProfile | null> {
  const row = await db.prepare("SELECT * FROM profiles WHERE id = ?").bind(id).first<Record<string, unknown>>();
  if (!row) return null;
  return {
    id: String(row.id),
    product_name: String(row.product_name),
    product_url: String(row.product_url ?? ""),
    currency: String(row.currency ?? "INR"),
    keywords: JSON.parse(String(row.keywords ?? "[]")),
    sources: JSON.parse(String(row.sources ?? "[]")),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

async function saveProfile(db: D1Database, p: UserProfile): Promise<void> {
  await db
    .prepare(
      `INSERT INTO profiles (id, product_name, product_url, currency, keywords, sources, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         product_name=excluded.product_name, product_url=excluded.product_url,
         currency=excluded.currency, keywords=excluded.keywords, sources=excluded.sources,
         updated_at=excluded.updated_at`,
    )
    .bind(p.id, p.product_name, p.product_url, p.currency, JSON.stringify(p.keywords), JSON.stringify(p.sources), p.created_at, p.updated_at)
    .run();
}

async function getHistory(db: D1Database, profileId: string): Promise<HistoryRow[]> {
  const res = await db
    .prepare("SELECT run_date, sku_count, median_price, p25_price, p75_price, avg_discount_pct, avg_image_count, changes_count FROM history WHERE profile_id = ? ORDER BY run_date ASC")
    .bind(profileId)
    .all<HistoryRow>();
  return res.results ?? [];
}

async function getLatestSnapshot(db: D1Database, profileId: string): Promise<DashboardPayload | null> {
  const row = await db
    .prepare("SELECT payload FROM snapshots WHERE profile_id = ? ORDER BY generated_at DESC LIMIT 1")
    .bind(profileId)
    .first<{ payload: string }>();
  if (!row) return null;
  const payload = JSON.parse(row.payload) as DashboardPayload;
  // Ensure older/seeded snapshots also expose the exact score breakdown.
  for (const product of payload.products) {
    product.score_breakdown = computeScoreBreakdown(product, payload.benchmarks);
  }
  if (payload.personalized?.your_product) {
    const yours = payload.products.find((p) => p.sku_id === payload.personalized.your_product?.sku_id);
    if (yours) payload.personalized.your_product = yours;
  }
  payload.history = await getHistory(db, profileId);
  return payload;
}

async function persist(
  db: D1Database,
  profile: UserProfile,
  products: ProductSnapshot[],
): Promise<DashboardPayload> {
  applyRuleBasedDirectives(products);
  const benchmarks = computeBenchmarks(products);
  const previous = (await getLatestSnapshot(db, profile.id))?.products ?? [];
  const changes = computeDiff(previous, products);
  const personalized = buildPersonalizedInsight(products, benchmarks, profile);
  const generatedAt = new Date().toISOString();
  const runDate = generatedAt.slice(0, 10);

  const payload: DashboardPayload = {
    id: profile.id,
    category_name: `${profile.product_name} — Market Watch`,
    generated_at: generatedAt,
    analysis_mode: "live_rules",
    benchmarks,
    changes,
    products,
    profile,
    personalized,
    history: [],
  };

  await saveProfile(db, profile);
  await db
    .prepare("INSERT INTO snapshots (id, profile_id, generated_at, analysis_mode, payload) VALUES (?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), profile.id, generatedAt, "live_rules", JSON.stringify(payload))
    .run();
  await db
    .prepare(
      `INSERT INTO history (profile_id, run_date, sku_count, median_price, p25_price, p75_price, avg_discount_pct, avg_image_count, changes_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(profile_id, run_date) DO UPDATE SET
         sku_count=excluded.sku_count, median_price=excluded.median_price,
         p25_price=excluded.p25_price, p75_price=excluded.p75_price,
         avg_discount_pct=excluded.avg_discount_pct, avg_image_count=excluded.avg_image_count,
         changes_count=excluded.changes_count`,
    )
    .bind(
      profile.id, runDate, benchmarks.sku_count, benchmarks.median_price, benchmarks.p25_price,
      benchmarks.p75_price, benchmarks.avg_discount_pct, benchmarks.avg_image_count, changes.length,
    )
    .run();

  payload.history = await getHistory(db, profile.id);
  return payload;
}

async function seedDemo(db: D1Database): Promise<void> {
  const existing = await db.prepare("SELECT id FROM profiles WHERE id = ?").bind(DEMO_ID).first();
  if (existing) return;
  const profile = { ...(demoSeed.profile as Omit<UserProfile, "id">), id: DEMO_ID };
  await saveProfile(db, profile);
  const payload = { ...(demoSeed as unknown as Omit<DashboardPayload, "id" | "history">), id: DEMO_ID, history: [] as HistoryRow[] };
  await db
    .prepare("INSERT INTO snapshots (id, profile_id, generated_at, analysis_mode, payload) VALUES (?, ?, ?, ?, ?)")
    .bind("seed-" + DEMO_ID, DEMO_ID, payload.generated_at, "live_rules", JSON.stringify(payload))
    .run();
  const b = payload.benchmarks;
  await db
    .prepare(
      `INSERT OR IGNORE INTO history (profile_id, run_date, sku_count, median_price, p25_price, p75_price, avg_discount_pct, avg_image_count, changes_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(DEMO_ID, payload.generated_at.slice(0, 10), b.sku_count, b.median_price, b.p25_price, b.p75_price, b.avg_discount_pct, b.avg_image_count, 0)
    .run();
}

async function runDiscoveryAndScrape(
  profile: UserProfile,
  maxUrls = MAX_LISTINGS,
): Promise<ProductSnapshot[]> {
  const { listings } = await discoverProductUrls(
    profile.product_name,
    profile.keywords,
    profile.currency,
    maxUrls,
  );
  const combined: DiscoveredListing[] = [];
  if (profile.product_url) {
    combined.push({
      url: profile.product_url,
      store: "Your product",
      title_hint: profile.product_name,
      currency: profile.currency,
      provider: "user",
    });
  }
  combined.push(...listings);
  const unique = [...new Map(combined.map((l) => [l.url, l])).values()].slice(0, maxUrls + 1);
  profile.sources = listings.map((l) => l.url);

  const scraped = await Promise.all(unique.map((l, i) => scrapeListing(l, profile.currency, i + 1)));
  const seen = new Set<string>();
  const products: ProductSnapshot[] = [];
  for (const p of scraped) {
    if (!p || seen.has(p.sku_id) || !p.title || p.price <= 0) continue;
    seen.add(p.sku_id);
    p.rank = products.length + 1;
    products.push(p);
  }
  return products;
}

async function refreshProfile(db: D1Database, profile: UserProfile, rediscover: boolean): Promise<DashboardPayload> {
  let urls = [...new Set([...(profile.product_url ? [profile.product_url] : []), ...profile.sources])];
  if (rediscover) {
    const { listings } = await discoverProductUrls(profile.product_name, profile.keywords, profile.currency, MAX_LISTINGS);
    profile.sources = listings.map((l) => l.url);
    urls = [...new Set([...(profile.product_url ? [profile.product_url] : []), ...profile.sources])];
  }
  const listings: DiscoveredListing[] = urls.slice(0, MAX_LISTINGS + 1).map((url, i) => ({
    url,
    store: url === profile.product_url ? "Your product" : "Market listing",
    title_hint: "",
    currency: profile.currency,
    provider: "saved",
  }));
  const scraped = await Promise.all(listings.map((l, i) => scrapeListing(l, profile.currency, i + 1)));
  const seen = new Set<string>();
  const products: ProductSnapshot[] = [];
  for (const p of scraped) {
    if (!p || seen.has(p.sku_id) || !p.title || p.price <= 0) continue;
    seen.add(p.sku_id);
    p.rank = products.length + 1;
    products.push(p);
  }
  if (!products.length) throw new Error("All saved sources failed to respond; try re-discovering.");
  profile.updated_at = new Date().toISOString();
  return persist(db, profile, products);
}

async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const db = env.DB;

  if (request.method === "GET" && path === "/health") {
    const count = await db.prepare("SELECT COUNT(*) AS n FROM profiles").first<{ n: number }>();
    return json({ ok: true, profiles: count?.n ?? 0 });
  }

  if (request.method === "GET" && path === "/api/profiles") {
    await seedDemo(db);
    const res = await db
      .prepare("SELECT id, product_name, currency, updated_at FROM profiles ORDER BY updated_at DESC LIMIT 20")
      .all();
    return json({ profiles: res.results ?? [] });
  }

  if (request.method === "GET" && path === "/api/dashboard") {
    await seedDemo(db);
    const id = url.searchParams.get("id");
    const chosen = id ? await getProfile(db, id) : null;
    if (id && !chosen) return json({ error: "Dashboard not found" }, 404);
    const latestId = chosen?.id ?? (await db.prepare("SELECT id FROM profiles ORDER BY updated_at DESC LIMIT 1").first<{ id: string }>())?.id;
    if (!latestId) return json({ error: "No dashboard available" }, 404);
    const payload = await getLatestSnapshot(db, latestId);
    if (!payload) return json({ error: "Snapshot not found" }, 404);
    return json(payload);
  }

  if (request.method === "POST" && path === "/api/onboard") {
    let body: { product_name?: unknown; product_url?: unknown; currency?: unknown };
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }
    const productName = String(body.product_name ?? "").trim();
    const productUrl = String(body.product_url ?? "").trim();
    const currency = String(body.currency ?? "INR").toUpperCase();
    if (productName.length < 2 || productName.length > 120) {
      return json({ error: "Enter a product name between 2 and 120 characters." }, 400);
    }
    if (!["INR", "GBP", "USD"].includes(currency)) {
      return json({ error: "Choose INR, GBP, or USD." }, 400);
    }
    if (productUrl && !/^https?:\/\/\S+$/i.test(productUrl)) {
      return json({ error: "Product URL must start with https:// or http://" }, 400);
    }

    const now = new Date().toISOString();
    const profile: UserProfile = {
      id: crypto.randomUUID(),
      product_name: productName,
      product_url: productUrl,
      currency,
      keywords: deriveKeywords(productName),
      sources: [],
      created_at: now,
      updated_at: now,
    };
    const products = await runDiscoveryAndScrape(profile);
    if (!products.length) {
      return json(
        { error: "We couldn't extract live listings for that product right now. Try a shorter product name or paste a product URL." },
        502,
      );
    }
    const payload = await persist(db, profile, products);
    return json(payload);
  }

  if (request.method === "POST" && path === "/api/refresh") {
    let body: { id?: unknown; rediscover?: unknown };
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }
    const id = String(body.id ?? "");
    const profile = await getProfile(db, id);
    if (!profile) return json({ error: "Dashboard not found" }, 404);
    const payload = await refreshProfile(db, profile, Boolean(body.rediscover));
    return json(payload);
  }

  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/") || path === "/health") {
      try {
        return await handleApi(request, env);
      } catch (err) {
        return json({ error: err instanceof Error ? err.message : "Unexpected server error" }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        const db = env.DB;
        const res = await db
          .prepare("SELECT id FROM profiles ORDER BY updated_at DESC LIMIT 3")
          .all<{ id: string }>();
        for (const row of res.results ?? []) {
          const profile = await getProfile(db, row.id);
          if (profile) {
            try {
              await refreshProfile(db, profile, false);
            } catch (e) {
              console.error(`Refresh failed for ${profile.id}:`, e);
            }
          }
        }
      })(),
    );
  },
};
