# ShelfSense — Hosted Website (Cloudflare Worker)

This folder is the hosted, no-setup version of ShelfSense. See the [root README](../README.md) for the user-facing guide, scoring formula, backend explanation and limitations.

**Live site → [https://shelfsense.hugo-fashion.workers.dev](https://shelfsense.hugo-fashion.workers.dev)**

It is a standalone Worker + D1 app (`shelfsense`), separate from the `geo-probe-mcp` Worker and from the local Python/Streamlit app in the repo root. `hugo-fashion` is just Cloudflare's shared account subdomain; a custom domain can be attached to remove it.

---

## Getting started (about 30 seconds)

1. Open the site above.
2. Type your product name — for example `Minimalist 10% Vitamin C Face Serum`.
3. *(Optional)* Paste the link to your own product page so we can match your listing exactly, and pick your market (India · INR, UK · GBP, US · USD).
4. Click **Build my dashboard**.

That's it. No sign-up, no config files, no API keys, no local setup. You can also click **+ New product** at any time to analyse another product, or switch between saved dashboards using the dropdown.

---

## What you'll see

| Section | What it tells you |
| --- | --- |
| **Your product at a glance** | Your listing score (0–100), market rank, price vs the category median, and gallery depth compared with the average. |
| **What to fix first** | Plain-English priority actions based on your actual gaps — missing images, recurring keywords you're not using, price position, thin copy. |
| **Exact score breakdown** | Expandable table showing the points you earned in each category with the real numbers substituted into the formula. |
| **The market right now** | Number of tracked listings, median / P25 / P75 prices, average visible discount, average images and description words. |
| **Four detail tabs** | *Overview & Changes* (category directives, change log, score & price charts, **actual source links**), *Creatives*, *Titles & Descriptions*, *Pricing & History*. |
| **Download CSV** | Export every listing's price, discount, stock, score, directive and source URL. |

Every listing in every table is a **clickable link to the exact public page we scraped**, along with how the data was extracted and when it was captured. You can verify any number yourself.

### Buttons on the dashboard

- **Refresh** — re-fetch the saved listing pages and update prices, stock and scores (logs any changes since the last run).
- **Discover new competitors** — run discovery again to find fresh listings in the category.
- **How it works** — opens the full methodology page: backend pipeline, exact scoring formula, benchmark definitions, and limitations.

---

## How the score works (no black box)

The 0–100 score is a **rule-based digital-shelf completeness score** — a deterministic heuristic, not an AI guess or a sales prediction.

| Component | Max points | Simple explanation |
| --- | ---: | --- |
| Gallery depth | 30 | Images relative to the category average (floored at 5 so small categories don't inflate scores). |
| Title structure | 25 | 25 points for 45–90 characters (brand + attribute + size without mobile truncation), otherwise 15. |
| Description & trust cues | 25 | Copy depth relative to the category average, plus up to 5 points for signals like "dermatologist tested", "sensitive skin", "how to use". |
| Stock availability | 20 | 20 in stock, 5 out of stock. |
| **Total** | **100** | Clamped to 10–100. |

The full formulas, the 16 trust/usage cues, benchmark definitions, and how the advice is generated are always visible on the site's **How it works** page.

### What happens behind the scenes

1. Your product name is turned into a short search query by removing generic stopwords.
2. Public catalogue search pages are fetched for your chosen market (Flipkart + HealthKart for INR, Cult Beauty + Lookfantastic for GBP, SkinStore + Lookfantastic for USD). Up to 10 relevant listing URLs are selected; your own URL is included first if you pasted one.
3. Each page is fetched (12-second timeout) and parsed in order: **JSON-LD → OpenGraph/product meta tags → `__NEXT_DATA__`**. Listings without a title and numeric price are discarded — nothing is invented.
4. Benchmarks, scores and plain-English directives are computed, your listing is matched, and the result is saved in a D1 database with a full change history.
5. A scheduled job refreshes recent dashboards every 3 days.

### Honest limitations

- Only public pages that expose structured product data can be read; some stores block automated requests and are skipped rather than estimated.
- Marketplace descriptions are often truncated, so description scores can understate a brand's real detail page.
- Scores measure listing completeness against the tracked set (up to 10 listings in one market) — **not** Google ranking, conversion rate, or revenue.
- We store only your product name, optional URL, discovered source URLs and snapshots/history. No accounts, cookies or personal tracking.

---

## For developers

Standalone Cloudflare Worker + D1 app (`shelfsense`), ported from the Python pipeline in [Ecomm-analytics](https://github.com/ShreyasKulkarni26/Ecomm-analytics). No runtime npm dependencies.

```
src/
  index.ts         HTTP API, onboarding/refresh flows, cron handler
  discovery.ts     keyword derivation + public catalogue discovery
  scraper.ts       JSON-LD / OpenGraph / Next.js extraction
  analyzer.ts      benchmarks, 0–100 score + breakdown, directives
  personalize.ts   product matching + priority actions
  diff.ts          snapshot change events
  types.ts         shared types
public/            static frontend (index.html, styles.css, app.js, favicon.svg)
migrations/        D1 schema (profiles, snapshots, history)
```

### API

| Method & path | Purpose |
| --- | --- |
| `GET /api/dashboard?id=<id>` | Latest dashboard + price history (defaults to the most recent profile; seeds a real demo dashboard on first use) |
| `GET /api/profiles` | List saved dashboards |
| `POST /api/onboard` | `{ "product_name": "...", "product_url": "...", "currency": "INR" }` → discovers, scrapes and persists a new dashboard |
| `POST /api/refresh` | `{ "id": "...", "rediscover": false }` → re-scrapes saved sources, optionally with fresh discovery |
| `GET /health` | Status and saved profile count |

### Deploy your own copy

```bash
npm install
npx wrangler d1 create shelfsense     # paste the new database_id into wrangler.jsonc
npm run db:migrate                    # applies migrations/0001_init.sql to remote D1
npm run typecheck
npm run deploy
```

`wrangler.jsonc` configures the Worker, D1 binding, static assets and the 3-day cron (`0 3 */3 * *`).
