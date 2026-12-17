from __future__ import annotations

import argparse
import json
import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import yaml

from src.analyzer import apply_rule_based_directives, compute_benchmarks, enrich_with_gemini
from src.diff_engine import compute_diff
from src.models import ChangeEvent, DashboardPayload, ProductSnapshot
from src.scraper import (
    discover_urls_from_sitemap,
    scrape_generic_product_url,
    scrape_shopify_store,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
SNAPSHOTS_DIR = DATA_DIR / "snapshots"
LATEST_PATH = DATA_DIR / "latest.json"
HISTORY_PATH = DATA_DIR / "history.json"
CONFIG_PATH = ROOT / "config" / "categories.yaml"


def _load_previous_products() -> list[ProductSnapshot]:
    if not LATEST_PATH.exists():
        return []
    try:
        raw = json.loads(LATEST_PATH.read_text(encoding="utf-8"))
        payload = DashboardPayload.model_validate(raw)
        return payload.products
    except Exception as exc:
        logger.warning("Could not load previous latest.json: %s", exc)
        return []


def _append_history(payload: DashboardPayload) -> None:
    history: list[dict[str, Any]] = []
    if HISTORY_PATH.exists():
        try:
            history = json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
        except Exception:
            history = []

    run_date = payload.generated_at[:10]
    entry = {
        "run_date": run_date,
        "sku_count": payload.benchmarks.sku_count,
        "median_price": payload.benchmarks.median_price,
        "p25_price": payload.benchmarks.p25_price,
        "p75_price": payload.benchmarks.p75_price,
        "avg_discount_pct": payload.benchmarks.avg_discount_pct,
        "avg_image_count": payload.benchmarks.avg_image_count,
        "changes_count": len(payload.changes),
    }

    history = [h for h in history if h.get("run_date") != run_date]
    history.append(entry)
    history.sort(key=lambda x: x["run_date"])
    HISTORY_PATH.write_text(json.dumps(history, indent=2), encoding="utf-8")


def _build_demo_seed() -> tuple[DashboardPayload, list[dict[str, Any]]]:
    """Generate clearly labeled sample seed data so the dashboard runs immediately."""
    today = datetime.now(timezone.utc).date()
    demo_items = [
        ("glowlab-vitc-10", "GlowLab D2C", "GlowLab 10% Vitamin C Face Serum with Ferulic Acid, 30ml", 599, 749, True, 6, 4.5, 412, "shopify_json", ["studio_hero", "ingredient_callout", "how_to_use", "before_after_or_social_proof"], "Brightening Vitamin C serum with 10% ethyl ascorbic acid and ferulic acid. Dermatologist tested, fragrance-free, and suitable for sensitive skin. How to use: apply 3-4 drops daily before SPF for visible dark spots reduction."),
        ("dermapure-vitc-15", "DermaPure", "DermaPure 15% Vitamin C Brightening Serum with E + Ferulic, 30ml", 699, 899, True, 7, 4.6, 890, "json_ld", ["studio_hero", "ingredient_callout", "how_to_use", "before_after_or_social_proof", "comparison_chart"], "Clinically tested 15% Vitamin C face serum targeting dullness and dark spots. Non-comedogenic, vegan, cruelty-free, and paraben-free formula with Vitamin E. How to use: press gently onto clean skin every morning and layer SPF."),
        ("lumiskn-c-20", "LumiSkn", "LumiSkn 20% Vitamin C Glow Serum 30ml", 499, 699, True, 4, 4.1, 155, "opengraph_meta", ["studio_hero", "ingredient_callout"], "Lightweight daily glow serum with 20% Vitamin C to help brighten uneven skin tone."),
        ("botanica-vitc-ha", "Botanica Co", "Botanica Co Vitamin C + Hyaluronic Acid Serum for Glowing Skin, 30ml", 849, 849, True, 5, 4.4, 310, "shopify_json", ["studio_hero", "ingredient_callout", "how_to_use"], "Botanical Vitamin C paired with hyaluronic acid for deep hydration and radiance. Fragrance-free, vegan, cruelty-free. Ideal for dry to combination skin. Apply mornings before moisturizer and sunscreen."),
        ("novaskin-vitc-10", "NovaSkin", "NovaSkin 10% Vitamin C & Niacinamide Daily Face Serum for Dark Spots and Uneven Tone, 30ml with Dropper", 449, 599, True, 6, 4.3, 624, "json_ld", ["studio_hero", "ingredient_callout", "how_to_use", "before_after_or_social_proof"], "Dual-active brightening formula combining 10% Vitamin C and 5% Niacinamide. Dermatologist tested and paraben-free. Targets dark spots, pores, and dullness. How to use: 3 drops AM/PM."),
        ("aurelia-vitc-pro", "Aurelia Lab", "Aurelia Lab Encapsulated Vitamin C Serum, 30ml", 1199, 1399, True, 8, 4.8, 1205, "next_data", ["studio_hero", "ingredient_callout", "how_to_use", "before_after_or_social_proof", "comparison_chart"], "Stabilized encapsulated Vitamin C serum engineered for sensitive skin with zero irritation. Clinically tested, dermatologist tested, non-comedogenic, fragrance-free, vegan. Proven dark spots fading and glow results in 4 weeks with SPF pairing."),
        ("clearco-vitc-mini", "ClearCo", "ClearCo Vitamin C Dropper Serum 15ml", 329, 399, False, 3, 3.9, 88, "shopify_json", ["studio_hero"], "Compact travel-size Vitamin C serum for daily skin brightening."),
        ("velvet-vitc-niac", "VelvetCare", "VelvetCare 10% Vitamin C Serum with Kakadu Plum, 30ml", 649, 799, True, 5, 4.2, 240, "json_ld", ["studio_hero", "ingredient_callout", "how_to_use"], "Antioxidant-rich Kakadu Plum Vitamin C serum formulated to brighten dull skin and soften early fine lines. Cruelty-free and paraben-free. How to use: apply 4 drops on cleansed face."),
        ("zenith-vitc-e", "Zenith Skin", "Zenith Skin Vitamin C + E Radiance Booster Serum, 30ml", 749, 999, True, 6, 4.5, 518, "shopify_json", ["studio_hero", "ingredient_callout", "how_to_use", "before_after_or_social_proof"], "Synergistic Vitamin C + E serum designed to defend against oxidative stress and revive tired skin. Dermatologist tested, suitable for sensitive skin, fragrance-free. Follow with broad-spectrum SPF."),
        ("solace-vitc-12", "Solace D2C", "Solace 12% Vitamin C Brightening Drops, 30ml", 549, 649, True, 4, 4.0, 179, "opengraph_meta", ["studio_hero", "ingredient_callout"], "Daily 12% Vitamin C drops to support even skin tone and natural glow. Vegan and cruelty-free formula."),
    ]

    products: list[ProductSnapshot] = []
    for idx, (sku_id, store, title, price, mrp, in_stock, img_cnt, rating, rev_cnt, method, ctags, desc) in enumerate(demo_items, start=1):
        discount = round(((mrp - price) / mrp) * 100, 1) if mrp and mrp > price else 0.0
        products.append(
            ProductSnapshot(
                sku_id=sku_id,
                source_store=store,
                source_url=f"https://example.com/products/{sku_id}",
                captured_at=today.isoformat(),
                rank=idx,
                title=title,
                vendor=store,
                product_type="Face Serum",
                price=float(price),
                mrp=float(mrp),
                discount_pct=discount,
                currency="INR",
                in_stock=in_stock,
                rating=rating,
                review_count=rev_cnt,
                extraction_method=method,
                description_text=desc,
                word_count=len(desc.split()),
                image_count=img_cnt,
                image_urls=[],
                tags=["vitamin c", "serum", "skincare"],
                creative_tags=ctags,
            )
        )

    apply_rule_based_directives(products)
    benchmarks = compute_benchmarks(products)
    changes = [
        ChangeEvent(sku_id="dermapure-vitc-15", title=products[1].title, change_type="price_drop", old_value="749", new_value="699", delta_pct=-6.7),
        ChangeEvent(sku_id="clearco-vitc-mini", title=products[6].title, change_type="stock_out", old_value="In Stock", new_value="Out of Stock"),
        ChangeEvent(sku_id="glowlab-vitc-10", title=products[0].title, change_type="image_change", old_value="5", new_value="6"),
    ]

    payload = DashboardPayload(
        category_name="Vitamin C Skincare (Demo Seed)",
        generated_at=datetime.now(timezone.utc).isoformat(),
        analysis_mode="demo_seed",
        benchmarks=benchmarks,
        changes=changes,
        products=products,
    )

    history = []
    for offset, med, avg_disc, avg_img in [
        (12, 675.0, 16.5, 4.9),
        (9, 660.0, 17.8, 5.0),
        (6, 649.0, 18.2, 5.1),
        (3, 639.0, 19.0, 5.2),
        (0, benchmarks.median_price, benchmarks.avg_discount_pct, benchmarks.avg_image_count),
    ]:
        history.append(
            {
                "run_date": (today - timedelta(days=offset)).isoformat(),
                "sku_count": len(products),
                "median_price": med,
                "p25_price": round(med * 0.82, 2),
                "p75_price": round(med * 1.18, 2),
                "avg_discount_pct": avg_disc,
                "avg_image_count": avg_img,
                "changes_count": 3 if offset == 0 else (offset % 3) + 1,
            }
        )

    return payload, history


def run_pipeline(demo: bool = False) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    SNAPSHOTS_DIR.mkdir(parents=True, exist_ok=True)

    if demo:
        logger.info("Generating demo seed data...")
        payload, history = _build_demo_seed()
        LATEST_PATH.write_text(payload.model_dump_json(indent=2), encoding="utf-8")
        HISTORY_PATH.write_text(json.dumps(history, indent=2), encoding="utf-8")
        snap_path = SNAPSHOTS_DIR / f"{payload.generated_at[:10]}.json"
        snap_path.write_text(payload.model_dump_json(indent=2), encoding="utf-8")
        logger.info("Wrote demo dataset to %s", LATEST_PATH)
        return

    config = yaml.safe_load(CONFIG_PATH.read_text(encoding="utf-8"))
    previous_products = _load_previous_products()
    all_products: list[ProductSnapshot] = []
    currency = config.get("currency", "INR")
    delay = float(config.get("request_delay_seconds", 1.5))
    use_crawl4ai = bool(config.get("use_crawl4ai_fallback", True))

    # 1. Shopify bulk JSON feeds
    for store in config.get("stores", []) or []:
        if store.get("platform") != "shopify":
            continue
        try:
            items = scrape_shopify_store(
                store_name=store["name"],
                domain=store["domain"],
                keywords=store.get("keywords", []),
                currency=currency,
                max_products=int(config.get("max_products_per_store", 15)),
                delay_seconds=delay,
            )
            all_products.extend(items)
        except Exception as exc:
            logger.error("Failed scraping Shopify store %s: %s", store.get("name"), exc)

    # 2. Direct universal product URLs (WooCommerce, Magento, custom D2C, etc.)
    for entry in config.get("generic_products", []) or []:
        url = entry.get("url")
        if not url:
            continue
        item = scrape_generic_product_url(
            url=url,
            store_name=entry.get("name", "Custom Store"),
            currency=currency,
            delay_seconds=delay,
            use_crawl4ai_fallback=use_crawl4ai,
            rank=len(all_products) + 1,
        )
        if item:
            all_products.append(item)

    # 3. Sitemap auto-discovery for non-Shopify catalogs
    for sm in config.get("sitemaps", []) or []:
        sm_url = sm.get("sitemap_url")
        if not sm_url:
            continue
        try:
            urls = discover_urls_from_sitemap(
                sitemap_url=sm_url,
                url_contains=sm.get("url_contains", "product"),
                keywords=sm.get("keywords"),
                max_urls=int(sm.get("max_urls", 10)),
                delay_seconds=delay,
            )
            for u in urls:
                item = scrape_generic_product_url(
                    url=u,
                    store_name=sm.get("name", "Sitemap Store"),
                    currency=currency,
                    delay_seconds=delay,
                    use_crawl4ai_fallback=use_crawl4ai,
                    rank=len(all_products) + 1,
                )
                if item:
                    all_products.append(item)
        except Exception as exc:
            logger.error("Failed sitemap crawl %s: %s", sm_url, exc)

    if not all_products:
        raise SystemExit(
            "No products scraped. Update config/categories.yaml with real storefront domains/URLs, "
            "or run `python -m src.pipeline --demo` to populate starter demo data."
        )

    # Deduplicate by sku_id while preserving order
    seen: set[str] = set()
    unique_products: list[ProductSnapshot] = []
    for p in all_products:
        if p.sku_id in seen:
            continue
        seen.add(p.sku_id)
        p.rank = len(unique_products) + 1
        unique_products.append(p)

    apply_rule_based_directives(unique_products)
    used_gemini = enrich_with_gemini(unique_products)
    benchmarks = compute_benchmarks(unique_products)
    changes = compute_diff(previous_products, unique_products)

    payload = DashboardPayload(
        category_name=config.get("category_name", "Category Intelligence"),
        analysis_mode="rules_plus_gemini" if used_gemini else "rules_only",
        benchmarks=benchmarks,
        changes=changes,
        products=unique_products,
    )

    LATEST_PATH.write_text(payload.model_dump_json(indent=2), encoding="utf-8")
    snap_path = SNAPSHOTS_DIR / f"{payload.generated_at[:10]}.json"
    snap_path.write_text(payload.model_dump_json(indent=2), encoding="utf-8")
    _append_history(payload)
    logger.info("Pipeline complete: %d SKUs saved (%s)", len(unique_products), payload.analysis_mode)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run e-commerce category intelligence pipeline")
    parser.add_argument("--demo", action="store_true", help="Write clearly labeled demo seed data")
    args = parser.parse_args()
    run_pipeline(demo=args.demo)
