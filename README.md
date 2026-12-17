# 📊 E-Commerce Category Intelligence

> **An automated competitor tracker and digital-shelf scorecard for e-commerce teams — built to run for ₹0 / $0.**

---

## 1. The Problem & Goal

Keeping track of competitor product pages by hand is slow, repetitive, and easy to miss. Paid digital-shelf tools cost hundreds of dollars a month.

**Goal:** Automatically check competitor product pages every 3 days, compare prices, discounts, photos, titles, and descriptions in one place, highlight what changed since the last check, and give clear, actionable recommendations to improve each product listing — using only free tools (**Python + GitHub Actions + Streamlit**).

---

## 2. Who This Is For

- **D2C Founders & Category Managers** who want a live view of competitor pricing and promotions.
- **Growth & Marketplace Marketers** who want to know why top listings convert better (more photos, stronger titles, clearer descriptions).
- **Analysts & Ops Teams** who want a clean CSV export and price-history chart without paying for SaaS subscriptions.

---

## 3. What It Does (Core Features)

| Capability | What You Get |
| :--- | :--- |
| **Automated Store Tracking** | Reads public product pages from Shopify, WooCommerce, Magento, Next.js, and custom D2C websites. |
| **Listing Quality Score (0–100)** | Grades every product based on photo count, title length, description depth, and stock availability. |
| **Actionable Recommendations** | Generates 4 plain-English tips per product: **Creative**, **Title**, **Description**, and **Pricing**. |
| **Change Alerts** | Automatically flags price drops, price increases (≥ 1%), out-of-stock / back-in-stock events, title edits, image updates, and new/removed products. |
| **Live Web Dashboard** | Interactive charts, storefront filters, price history trends, and one-click CSV download. |
| **Optional AI Upgrade** | Works 100% free with built-in rules; optionally add a `GEMINI_API_KEY` for AI-written recommendations. |

---

## 4. How It Works

```mermaid
flowchart LR
    A["1. Your Watchlist\n(config/categories.yaml)"] --> B["2. Automated Collector\nReads public product pages"]
    B --> C["3. Analyzer & Diff Engine\nScores listings & spots changes"]
    C --> D["4. Saved Snapshots\n(data/latest.json & history.json)"]
    D --> E["5. Live Dashboard\nCharts, tables & CSV export"]
```

1. **You set the watchlist:** List the Shopify stores, product links, or website sitemaps you want to track in `config/categories.yaml`.
2. **Collector gathers product details:** Every 3 days (via GitHub Actions), the script visits those public pages and extracts title, price, MRP, discount, stock status, description, and image count.
3. **Analyzer grades & compares:** It calculates category averages (like median price and average photo count), scores each product from 0 to 100, and compares today's snapshot against the previous run to log what changed.
4. **Dashboard updates automatically:** Results are saved to `data/` and displayed in the Streamlit web app.

---

## 5. What You See in the Dashboard

The web app (`app.py`) has a sidebar filter (by store, in-stock status, and minimum score) and **4 main tabs**:

1. **Overview & Changes**
   - Top-level category takeaways (e.g., ideal photo count, title length, and price sweet spot).
   - A table of **What Changed Since Last Run** (price drops, stock-outs, image updates).
   - Charts comparing listing quality scores by store and overall price distribution.
2. **Creatives (Product Photos)**
   - Shows which visual patterns are common across the category (hero shots, ingredient callouts, how-to-use slides, comparison charts).
   - Compares each product's image count against the category average, with specific tips to improve.
3. **Titles & Descriptions**
   - Shows the most common keywords used in product titles.
   - Plots title length vs. description word count so you can spot thin or overly long listings.
4. **Pricing & History**
   - Tracks the category's **P25, Median, and P75 price bands** over time.
   - Full pricing table with a **Download filtered insights as CSV** button.

---

## 6. Quick Setup Guide

### Option A: Try It Locally in 2 Minutes

```bash
# 1. Create and activate a Python virtual environment
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

# 2. Install required packages
pip install -r requirements.txt

# 3. Generate sample demo data
python -m src.pipeline --demo

# 4. Open the dashboard in your browser
streamlit run app.py
```

To run the automated test suite:
```bash
pip install pytest
pytest -v
```

### Option B: Run Live & Publish Free Online

1. **Add your stores:** Edit `config/categories.yaml` with real Shopify domains (`stores:`), individual product URLs (`generic_products:`), or sitemaps (`sitemaps:`).
2. **Allow GitHub Actions to save data:** In your GitHub repo, go to **Settings → Actions → General → Workflow permissions** and select **Read and write permissions**.
3. **Deploy the dashboard:** Sign in at [share.streamlit.io](https://share.streamlit.io) with GitHub, choose this repo, set **Main file path** to `app.py`, and click **Deploy**.
4. **Run your first live check:** In GitHub, go to **Actions → Scrape and Analyze Category → Run workflow**. (After that, it runs automatically every 3 days.)
5. *(Optional)* **Enable Gemini AI tips:** Uncomment `google-genai==1.2.0` in `requirements.txt` and add `GEMINI_API_KEY` under **Settings → Secrets and variables → Actions**.

---

## 7. Known Limitations

- **Large Marketplaces (Amazon, Flipkart, Myntra):** These sites block automated requests from cloud servers like GitHub Actions. To track them, run a headless scraper locally on your own computer/network and push the resulting JSON snapshot to `data/`.

---

## 8. Project Files (Quick Reference)

- `app.py` — The interactive Streamlit web dashboard.
- `config/categories.yaml` — Where you configure which stores and products to track.
- `src/pipeline.py` — Main runner (`--demo` for sample data, or no flag for live scraping).
- `src/scraper.py` — Collects product data from Shopify, JSON-LD, OpenGraph, Next.js, and sitemaps.
- `src/analyzer.py` — Computes benchmarks, 0–100 scores, and improvement tips.
- `src/diff_engine.py` — Detects price, stock, title, and image changes between runs.
- `data/` — Stores `latest.json`, `history.json`, and dated snapshots.
- `.github/workflows/scrape_and_analyze.yml` — Scheduled GitHub Actions automation (every 3 days).
- `tests/test_pipeline.py` — Automated tests for scraping, scoring, diffing, and the dashboard.
