# ShelfSense

**Tell us what you sell. We find comparable listings on the open web and build your personalised dashboard — automatically.**

No YAML files, no storefront IDs, no manual watchlists, no installation.

👉 **Open the hosted website: [https://shelfsense.hugo-fashion.workers.dev](https://shelfsense.hugo-fashion.workers.dev)**

> `hugo-fashion` is just Cloudflare's shared account subdomain — ShelfSense is its own app and database. A custom domain (e.g. `shelfsense.com`) can be attached to remove it.

---

## Start in 30 seconds

1. Open the site above.
2. Type your product name, e.g. `Minimalist 10% Vitamin C Face Serum`.
3. *(Optional)* Paste your own product page URL so we can match your listing exactly, and pick your market (India · INR, UK · GBP, US · USD).
4. Click **Build my dashboard**.

That's the whole setup. No account, no API key, no config file. Use **+ New product** to analyse more products, or the dropdown to switch between saved dashboards.

---

## What you get

| Section | What it tells you |
| --- | --- |
| **Your product at a glance** | Your listing score (0–100), market rank, price vs. the category median, and gallery depth vs. the average. |
| **What to fix first** | Plain-English priority actions based on your real gaps — missing images, recurring title keywords you're not using, price position, thin copy. |
| **Exact score breakdown** | Expandable table showing the points you earned in each component with your actual numbers substituted into the formula. |
| **The market right now** | Tracked listings, median / P25 / P75 prices, average visible discount, average images and description words. |
| **4 detail tabs** | *Overview & Changes* (category directives, change log, score & price charts, **actual source links**), *Creatives*, *Titles & Descriptions*, *Pricing & History*. |
| **Download CSV** | Every listing's price, discount, stock, score, directive and source URL. |

Every listing in every table is a **clickable link to the exact public page we scraped**, with the extraction method (`json_ld`, `opengraph_meta`, `next_data`) and capture date. You can check any number yourself.

Dashboard buttons: **Refresh** (re-check saved listings and log changes), **Discover new competitors** (find fresh listings), and **How it works** (full methodology). Saved dashboards also auto-refresh every 3 days.

---

## How the score is assigned (no black box)

The 0–100 score is a **rule-based digital-shelf completeness score** — deterministic, reproducible, and not an AI guess or a sales prediction.

| Component | Max | Plain-English rule |
| --- | ---: | --- |
| Gallery depth | 30 | `min(30, floor((image_count / max(avg_image_count, 5)) × 25))` — more images than the category average earns more points; the denominator floors at 5 so small categories don't inflate scores. |
| Title structure | 25 | `25` for 45–90 characters (brand + attribute + size without mobile truncation), otherwise `15`. |
| Description & trust cues | 25 | `min(25, floor((word_count / max(avg_word_count, 80)) × 20) + min(5, cues))` — copy depth plus up to 5 points for signals like "dermatologist tested", "sensitive skin", "how to use". |
| Stock availability | 20 | `20` in stock, `5` out of stock. |
| **Total** | **100** | Clamped to `10–100`. |

The 16 trust/usage cues counted: *sensitive, clinically, dermatologist, tested, fragrance-free, paraben-free, vegan, cruelty-free, non-comedogenic, how to use, ingredients, results, spf, glow, brighten, dark spots*.

Benchmarks are computed from the current snapshot: median / P25 / P75 are linear-interpolated price percentiles, discount is `(MRP − price) / MRP × 100` when MRP exists (otherwise `0`, never guessed), and top title keywords are ranked by how many titles contain each token after stopword removal.

---

## What happens behind the scenes

1. **Query** — generic stopwords are stripped from your product name to build a short, focused search query.
2. **Discover** — public catalogue search pages are fetched for your chosen market: **INR** → Flipkart + HealthKart · **GBP** → Cult Beauty + Lookfantastic · **USD** → SkinStore + Lookfantastic. Up to 10 relevant product URLs are chosen (your own URL first if provided).
3. **Extract** — each page is fetched with a 12-second timeout and parsed in order: **JSON-LD → OpenGraph / product meta → `__NEXT_DATA__`**. Title, price, MRP, discount, stock, rating, description and images are captured. A listing with no title or numeric price is discarded — **nothing is fabricated**.
4. **Analyse & personalise** — benchmarks, scores and four directives (creative, title, description, pricing) are computed; your listing is matched by URL, or by name/slug token overlap (≥85% = exact, 60–84% = partial, below that we honestly say "unmatched").
5. **Store & refresh** — results go into a D1 database (`profiles`, `snapshots`, `history`). Refreshes diff the new snapshot against the previous one and log price changes ≥1%, stock flips, title edits, image-count changes, and new/removed listings.

### Honest limitations

- Only public pages exposing structured product data can be read; some stores block automated requests or require JavaScript, and those listings are skipped rather than estimated.
- Marketplace descriptions are often truncated, so description scores can understate a brand's real detail page.
- Scores measure listing completeness against the tracked set (up to 10 listings in one market) — **not** Google ranking, conversion rate, or revenue.
- We store only your product name, optional URL, discovered source URLs, and snapshots/history. No accounts, cookies, or personal tracking.

---

## Want to run it yourself?

This repo contains **both** implementations: the hosted Cloudflare Worker website (`shelfsense/`) and the original Python/Streamlit app (root).

### Option A — Your own hosted website (Cloudflare Worker + D1)

```bash
cd shelfsense
npm install
npx wrangler d1 create shelfsense      # paste the new database_id into wrangler.jsonc
npm run db:migrate                     # applies migrations/0001_init.sql to remote D1
npm run typecheck
npm run deploy
```

The Worker serves the static frontend, runs the TypeScript port of the pipeline, persists to D1, and refreshes recent profiles on a cron (`0 3 */3 * *`). See [`shelfsense/README.md`](shelfsense/README.md) for API details.

### Option B — Local Python app (Streamlit)

```bash
python -m venv .venv
.\.venv\Scripts\Activate.ps1   # Windows PowerShell
# source .venv/bin/activate    # macOS / Linux
pip install -r requirements.txt
streamlit run app.py
```

Then type your product name in the form and click **Build my dashboard**.

Same flow from the command line:

```bash
python -m src.pipeline --onboard "Minimalist 10% Vitamin C Face Serum" --currency INR
python -m src.pipeline --onboard "Sunday Riley C.E.O. 15% Vitamin C Serum" --currency GBP --url "https://..."
python -m src.pipeline --refresh       # re-discover new competitors
python -m src.pipeline                 # refresh saved profile, or run optional YAML watchlist
```

Your profile is saved to `data/profile.json`; dashboards to `data/latest.json`, `data/history.json`, and `data/snapshots/YYYY-MM-DD.json`.

Optional: deploy `app.py` on [share.streamlit.io](https://share.streamlit.io) from this repo, then run **Actions → Scrape and Analyze Category → Run workflow** (also scheduled every 3 days) with **Settings → Actions → General → Workflow permissions → Read and write permissions** enabled.

Optional upgrades: `GEMINI_API_KEY` for AI-written recommendations (uncomment `google-genai==1.2.0` in `requirements.txt`), `config/categories.yaml` for an advanced pinned watchlist (not needed for normal use), or `python -m src.pipeline --demo` for labelled synthetic test data.

---

## Repository layout

| Path | Purpose |
| :--- | :--- |
| `shelfsense/` | **Hosted website** — Cloudflare Worker, TypeScript pipeline, static frontend, D1 migration |
| `app.py` | Local Streamlit onboarding form + personalised dashboard |
| `src/discovery.py` | Turns a product name into candidate public product URLs |
| `src/personalize.py` | Matches your product and writes your priority actions |
| `src/pipeline.py` | Onboarding, refresh, scoring, diffing, and snapshot persistence |
| `src/scraper.py` | Layered public-page extractor (Shopify JSON, JSON-LD, OpenGraph, Next.js, Crawl4AI) |
| `src/analyzer.py` | Benchmarks, 0–100 scores, and listing directives |
| `src/diff_engine.py` | Price, stock, title, and image change detection |
| `src/models.py` | Pydantic data models including `UserProfile` and `PersonalizedInsight` |
| `config/categories.yaml` | Optional advanced watchlist (only used if no onboarding profile exists) |
| `data/` | `profile.json`, `latest.json`, `history.json`, `snapshots/` |
| `.github/workflows/scrape_and_analyze.yml` | Scheduled Python refresh every 3 days |
| `tests/test_pipeline.py` | Automated tests for the Python pipeline and app |

### Hosted Worker API (`shelfsense/`)

| Method & path | Purpose |
| --- | --- |
| `GET /api/dashboard?id=<id>` | Latest dashboard + price history (defaults to most recent; seeds a real demo on first use) |
| `GET /api/profiles` | List saved dashboards |
| `POST /api/onboard` | `{ "product_name": "...", "product_url": "...", "currency": "INR" }` → discover, scrape, persist |
| `POST /api/refresh` | `{ "id": "...", "rediscover": false }` → re-scrape saved sources, optionally with fresh discovery |
| `GET /health` | Status and saved profile count |
