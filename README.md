# ShelfSense — Your Product, Benchmarked

> **Tell us your product. We find its competitors on the open web and build your personalised dashboard — automatically, for ₹0 / $0.**

No YAML files, no storefront IDs, no manual watchlists. Type a product name, optionally paste its listing URL, and ShelfSense discovers comparable public listings, extracts live prices/photos/titles/descriptions, scores them, and shows exactly what to fix on *your* listing.

---

## The user flow (3 steps)

```mermaid
flowchart LR
    A["1. Type your product\n(name + optional URL)"] --> B["2. Auto-discover & scrape\npublic storefronts"]
    B --> C["3. Personalised dashboard\nyour rank, gaps & priority fixes"]
    C --> D["Refresh / Discover new\ncompetitors on demand"]
```

1. **Onboard in one form.** Open the app, type e.g. `Minimalist 10% Vitamin C Face Serum`, choose your market/currency (`INR`, `GBP`, `USD`), and optionally paste your own product URL for an exact match.
2. **We do the research.** `src/discovery.py` searches public catalogues (Flipkart, HealthKart, Cult Beauty, Lookfantastic, SkinStore, plus optional Shopify stores), filters for relevance, and `src/scraper.py` extracts title, price, MRP, discount, stock, rating, description, and image count via JSON-LD → OpenGraph → `__NEXT_DATA__` → optional headless rendering.
3. **Your dashboard is ready.** Your product is highlighted among comparable listings with its score, market rank, price vs. median, image gap, missing title keywords, and a numbered **What to fix first** list. Every refresh also logs price/stock/title/image changes and updates the price-history chart.

That's it. You never edit a config file to use the product.

---

## What's in your dashboard

- **Your product at a glance** — score / 100, rank among discovered listings, your price vs. median, and image count vs. category average.
- **What to fix first** — personalised priority actions (gallery, title keywords, price positioning, description depth).
- **Overview & Changes** — category directives, price drops / stock-outs / image changes since the last run, score and price-distribution charts.
- **Creatives** — which visual patterns (hero shot, ingredient callout, how-to-use, proof) top listings use, and how your gallery compares.
- **Titles & Descriptions** — most frequent recurring title keywords, missing keywords in *your* title, and title length vs. description depth.
- **Pricing & History** — P25 / median / P75 price trend over time, full comparison table, and one-click CSV export.

Buttons in the top bar: **Refresh** (re-check saved listings) and **Change product** (onboard a different product). The sidebar has **Discover new competitors** to re-run web discovery and add new listings.

---

## Quick start

```bash
python -m venv .venv
.\.venv\Scripts\Activate.ps1   # Windows PowerShell
# source .venv/bin/activate    # macOS / Linux
pip install -r requirements.txt
streamlit run app.py
```

Then type your product name in the form and click **Build my dashboard**.

### Command line (same flow, no browser form)

```bash
python -m src.pipeline --onboard "Minimalist 10% Vitamin C Face Serum" --currency INR
python -m src.pipeline --onboard "Sunday Riley C.E.O. 15% Vitamin C Serum" --currency GBP --url "https://..."
python -m src.pipeline --refresh       # re-discover new competitors
python -m src.pipeline                 # refresh saved profile, or run optional YAML watchlist
```

Your onboarding is saved to `data/profile.json`; your dashboard to `data/latest.json`, `data/history.json`, and `data/snapshots/YYYY-MM-DD.json`.

### Optional: scheduled auto-refresh on GitHub

1. Go to **Settings → Actions → General → Workflow permissions** and select **Read and write permissions**.
2. Deploy `app.py` on [share.streamlit.io](https://share.streamlit.io) from this repo.
3. **Actions → Scrape and Analyze Category → Run workflow** (then runs automatically every 3 days). With `data/profile.json` committed, scheduled runs automatically refresh *your* personalised dashboard.

### Optional upgrades

- **`GEMINI_API_KEY`** — replaces rule-based tips with AI-written recommendations (uncomment `google-genai==1.2.0` in `requirements.txt`).
- **`config/categories.yaml`** — advanced only: lets power users pin specific Shopify stores, product URLs, or sitemaps when no onboarding profile exists. Not needed for normal use.
- **`python -m src.pipeline --demo`** — generates clearly labelled synthetic seed data for testing.

---

## Known limitations

- Some large marketplaces (e.g. Amazon, Myntra) block automated requests from cloud IPs like GitHub Actions. Discovery currently covers public product pages that expose structured data; run locally and commit `data/` if a scheduled GitHub Actions run gets blocked.
- Exact matching works best when you paste your product URL; name-only matching flags a "partial" match when close.

---

## Project files

| File | Purpose |
| :--- | :--- |
| `app.py` | Onboarding form + personalised Streamlit dashboard |
| `src/discovery.py` | Turns a product name into candidate public product URLs |
| `src/personalize.py` | Matches your product and writes your priority actions |
| `src/pipeline.py` | Onboarding, refresh, scoring, diffing, and snapshot persistence |
| `src/scraper.py` | Layered public-page extractor (Shopify JSON, JSON-LD, OpenGraph, Next.js, Crawl4AI) |
| `src/analyzer.py` | Benchmarks, 0–100 scores, and listing directives |
| `src/diff_engine.py` | Price, stock, title, and image change detection |
| `src/models.py` | Pydantic data models including `UserProfile` and `PersonalizedInsight` |
| `config/categories.yaml` | Optional advanced watchlist (only used if no profile exists) |
| `data/` | `profile.json`, `latest.json`, `history.json`, `snapshots/` |
| `.github/workflows/scrape_and_analyze.yml` | Scheduled refresh every 3 days |
| `tests/test_pipeline.py` | Automated tests for discovery, personalisation, scraping, scoring, diffing, and the app |
