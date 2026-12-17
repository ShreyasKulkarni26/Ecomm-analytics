# 📊 E-Commerce Category Intelligence

An automated, zero-cost (**₹0 / $0**) digital shelf intelligence pipeline and interactive dashboard built with **Python**, **GitHub Actions**, **Plotly**, and **Streamlit**.

It crawls public product pages across **Shopify, WooCommerce, Magento, Next.js, and custom D2C storefronts**, benchmarks pricing, creatives, titles, and descriptions, detects run-over-run catalog changes, and publishes an interactive analytics dashboard directly from your GitHub repository.

---

## ✨ Key Features

- **5-Layer Zero-Cost Scraping Engine (`src/scraper.py`)**
  1. **Shopify Bulk Feed (`/products.json`)** — Fast structured catalog crawl for Shopify D2C brands with keyword filtering.
  2. **Universal JSON-LD (`application/ld+json`)** — Extracts Schema.org `Product` / `ProductGroup` / `@graph` metadata (price, MRP, availability, description, images, rating, review count).
  3. **OpenGraph & Meta Tags** — Fallback for `og:title`, `product:price:amount`, `og:description`, and product images.
  4. **Embedded `__NEXT_DATA__` Parser** — Fallback for Next.js / React storefronts.
  5. **Sitemap Auto-Discovery (`sitemap.xml`)** — Discovers matching product URLs on non-Shopify sites automatically.
  6. *(Optional)* **Crawl4AI / Playwright Fallback** — Headless browser rendering for JS-heavy storefronts (uncomment `crawl4ai` in `requirements.txt`).

- **Deterministic Analyzer & Scoring (`src/analyzer.py`)**
  - Computes category-wide benchmarks (`median_price`, `p25_price`, `p75_price`, `avg_discount_pct`, `avg_image_count`, `avg_title_chars`, `avg_word_count`, top title keywords, and creative pattern coverage).
  - Scores every SKU (`0–100`) and generates actionable **Creative**, **Title**, **Description**, and **Pricing** directives with zero API cost.
  - *(Optional)* **Gemini API Enrichment** — Set `GEMINI_API_KEY` and uncomment `google-genai` in `requirements.txt` to upgrade directives with LLM-generated conversion insights (`rules_plus_gemini` mode).

- **Run-over-Run Change Detection (`src/diff_engine.py`)**
  - Compares each run against `data/latest.json` and logs `price_drop`, `price_increase` (≥ 1%), `stock_out`, `back_in_stock`, `title_edit`, `image_change`, `new_sku`, and `removed_sku`.
  - Appends historical price-band and catalog metrics to `data/history.json` and archives daily snapshots in `data/snapshots/YYYY-MM-DD.json`.

- **Interactive Streamlit Dashboard (`app.py`)**
  - **Overview & Changes:** Category directives, run-over-run change log, listing quality score by store, and price distribution.
  - **Creatives:** Creative pattern coverage, gallery image count vs. category average, and per-SKU creative directives.
  - **Titles & Descriptions:** Top recurring title keywords, title length vs. description depth scatter plot, and copy directives.
  - **Pricing & History:** P25 / Median / P75 price band trends over time, full SKU pricing table, and one-click CSV export.
  - **Sidebar Filters:** Filter by storefront, in-stock status, and minimum listing score.

---

## 🏗️ Architecture

```mermaid
flowchart LR
    C[config/categories.yaml] --> P[src/pipeline.py]
    P --> S[src/scraper.py]
    S --> A[src/analyzer.py]
    A --> D[src/diff_engine.py]
    D --> J[(data/latest.json\ndata/history.json\ndata/snapshots/)]
    J --> UI[app.py\nStreamlit Dashboard]
    GA[GitHub Actions\nEvery 3 days] -->|runs & commits| P
```

---

## 📁 Project Structure

```text
ecom-category-intel/
├── .github/
│   └── workflows/
│       └── scrape_and_analyze.yml   # Scheduled CI pipeline (every 3 days + manual dispatch)
├── config/
│   └── categories.yaml              # Storefronts, generic product URLs, and sitemaps to track
├── data/
│   ├── latest.json                  # Latest normalized snapshot + benchmarks + changes
│   ├── history.json                 # Time-series category price & metric history
│   └── snapshots/                   # Dated JSON snapshots (YYYY-MM-DD.json)
├── src/
│   ├── models.py                    # Pydantic schemas (ProductSnapshot, ChangeEvent, DashboardPayload)
│   ├── scraper.py                   # Shopify, JSON-LD, OpenGraph, __NEXT_DATA__, Sitemap & Crawl4AI
│   ├── analyzer.py                  # Rule-based benchmarking, scoring, directives & Gemini enrichment
│   ├── diff_engine.py               # Run-over-run catalog & price diffing
│   └── pipeline.py                  # CLI entrypoint (--demo or live config-driven crawl)
├── tests/
│   └── test_pipeline.py             # Unit & Streamlit AppTest suite
├── app.py                           # Streamlit dashboard
├── requirements.txt                 # Pinned dependencies
└── README.md
```

---

## 🚀 Quickstart (Local)

```bash
# 1. Create and activate a virtual environment
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

# 2. Install dependencies
pip install -r requirements.txt

# 3. Generate starter demo data
python -m src.pipeline --demo

# 4. Launch the dashboard
streamlit run app.py
```

### Run Tests

```bash
pip install pytest
pytest -v
```

---

## ⚙️ Configuration (`config/categories.yaml`)

Edit `config/categories.yaml` to point the pipeline at real storefronts:

```yaml
category_name: "Vitamin C Skincare (Multi-Platform Benchmark)"
currency: "INR"
max_products_per_store: 15
request_delay_seconds: 1.5
use_crawl4ai_fallback: true

# 1. Shopify D2C storefronts (fastest bulk crawl via /products.json)
stores:
  - name: "Example Shopify Store"
    domain: "example-skincare-a.com"
    platform: "shopify"
    keywords: ["vitamin c", "serum", "niacinamide", "glow"]

# 2. Individual non-Shopify product URLs (WooCommerce, Magento, custom D2C)
generic_products:
  - name: "Example D2C Brand"
    url: "https://example-brand.com/products/vitamin-c-serum"

# 3. Sitemap auto-discovery for non-Shopify catalogs
sitemaps:
  - name: "Example WooCommerce Brand"
    sitemap_url: "https://example-woo-store.com/product-sitemap.xml"
    url_contains: "/product/"
    keywords: ["vitamin-c", "serum"]
    max_urls: 10
```

Then run a live crawl:

```bash
python -m src.pipeline
```

---

## ☁️ Deploy to GitHub + Streamlit Community Cloud (Free)

1. **Push this repository to GitHub.**
2. **Enable GitHub Actions write permissions:**
   - Go to **Settings → Actions → General → Workflow permissions** and select **Read and write permissions**.
3. *(Optional)* **Enable Gemini API directives:**
   - Uncomment `google-genai==1.2.0` in `requirements.txt`.
   - Add `GEMINI_API_KEY` under **Settings → Secrets and variables → Actions**.
4. **Deploy on Streamlit Community Cloud:**
   - Sign in at [share.streamlit.io](https://share.streamlit.io) with GitHub.
   - Select your repository, set **Main file path** to `app.py`, and click **Deploy**.
5. **Trigger your first live run:**
   - Go to **Actions → Scrape and Analyze Category → Run workflow**.
   - The workflow also runs automatically every 3 days at `03:00 UTC` (`08:30 IST`) and commits updated snapshots back to `data/`.

---

## 📝 Major Marketplaces Note

Large marketplaces (Amazon, Flipkart, Myntra) aggressively block cloud CI datacenter IPs such as GitHub Actions. To track those platforms, run a Playwright/Crawl4AI scraper locally on your residential IP and commit only the resulting JSON snapshot to `data/`.
