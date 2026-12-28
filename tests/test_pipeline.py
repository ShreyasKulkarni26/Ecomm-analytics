from __future__ import annotations

import json
from pathlib import Path

from bs4 import BeautifulSoup
from streamlit.testing.v1 import AppTest

from src.analyzer import apply_rule_based_directives, compute_benchmarks
from src.diff_engine import compute_diff
from src.discovery import build_search_query, derive_keywords
from src.models import ProductSnapshot, UserProfile
from src.personalize import build_personalized_insight
from src.pipeline import _build_demo_seed
from src.scraper import (
    _parse_price,
    parse_product_html,
    strip_html,
)


def _make_product(
    sku_id: str = "sku-1",
    title: str = "GlowLab 10% Vitamin C Face Serum, 30ml",
    price: float = 599.0,
    mrp: float | None = 799.0,
    in_stock: bool = True,
    image_count: int = 6,
    desc: str = (
        "Dermatologist tested Vitamin C serum for sensitive skin. "
        "Fragrance-free, vegan, cruelty-free. How to use: apply 3 drops daily before SPF."
    ),
) -> ProductSnapshot:
    discount = round(((mrp - price) / mrp) * 100, 1) if mrp and mrp > price else 0.0
    return ProductSnapshot(
        sku_id=sku_id,
        source_store="GlowLab",
        source_url=f"https://example.com/products/{sku_id}",
        captured_at="2026-12-17",
        rank=1,
        title=title,
        price=price,
        mrp=mrp,
        discount_pct=discount,
        in_stock=in_stock,
        image_count=image_count,
        description_text=desc,
        word_count=len(desc.split()),
    )


def test_strip_html_and_parse_price():
    assert strip_html("<p>Hello &amp; <b>World</b></p>") == "Hello & World"
    assert _parse_price("₹ 1,299.50") == 1299.50
    assert _parse_price(599) == 599.0
    assert _parse_price(0) is None
    assert _parse_price("free") is None


def test_extract_json_ld_product():
    html_doc = """
    <html><head>
    <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "Product",
      "name": "Test Vitamin C Serum",
      "description": "<p>Brightening serum</p>",
      "image": ["https://cdn.example.com/1.jpg", "https://cdn.example.com/2.jpg"],
      "offers": {
        "@type": "Offer",
        "price": "699",
        "priceCurrency": "INR",
        "availability": "https://schema.org/InStock"
      },
      "aggregateRating": {"ratingValue": "4.6", "reviewCount": "120"}
    }
    </script>
    </head><body></body></html>
    """
    snap = parse_product_html(html_doc, "https://example.com/products/vitc", "TestStore")
    assert snap is not None
    assert snap.extraction_method == "json_ld"
    assert snap.title == "Test Vitamin C Serum"
    assert snap.price == 699.0
    assert snap.in_stock is True
    assert snap.rating == 4.6
    assert snap.review_count == 120
    assert snap.image_count == 2


def test_extract_opengraph_and_next_data():
    og_html = """
    <html><head>
      <meta property="og:title" content="OG Glow Serum" />
      <meta property="og:description" content="Daily glow serum" />
      <meta property="product:price:amount" content="499" />
      <meta property="og:image" content="https://cdn.example.com/og.jpg" />
    </head></html>
    """
    og_snap = parse_product_html(og_html, "https://example.com/products/og", "OGStore")
    assert og_snap is not None
    assert og_snap.extraction_method == "opengraph_meta"
    assert og_snap.title == "OG Glow Serum"
    assert og_snap.price == 499.0

    next_html = """
    <html><body>
      <script id="__NEXT_DATA__" type="application/json">
        {"props": {"pageProps": {"product": {"title": "Next Serum", "price": 899, "images": ["a.jpg"]}}}}
      </script>
    </body></html>
    """
    next_snap = parse_product_html(next_html, "https://example.com/products/next", "NextStore")
    assert next_snap is not None
    assert next_snap.extraction_method == "next_data"
    assert next_snap.title == "Next Serum"
    assert next_snap.price == 899.0


def test_analyzer_benchmarks_and_directives():
    products = [
        _make_product("sku-1", price=599, mrp=799, image_count=6),
        _make_product("sku-2", title="Short Serum", price=999, mrp=999, image_count=2, desc="Simple serum."),
        _make_product("sku-3", price=399, mrp=499, image_count=8, in_stock=False),
    ]
    apply_rule_based_directives(products)
    bench = compute_benchmarks(products)

    assert bench.sku_count == 3
    assert bench.median_price == 599.0
    assert len(bench.category_directives) == 4
    for p in products:
        assert 10 <= p.score <= 100
        assert p.directives.creative
        assert p.directives.title
        assert p.directives.description
        assert p.directives.pricing


def test_diff_engine_detects_changes():
    prev = [
        _make_product("sku-1", price=700, in_stock=True, image_count=5),
        _make_product("sku-2", title="Old Title", price=500, in_stock=False, image_count=4),
        _make_product("sku-removed", price=400),
    ]
    curr = [
        _make_product("sku-1", price=600, in_stock=False, image_count=6),
        _make_product("sku-2", title="New Title", price=500, in_stock=True, image_count=4),
        _make_product("sku-new", price=850),
    ]
    events = compute_diff(prev, curr)
    types = {e.change_type for e in events}
    assert {"price_drop", "stock_out", "image_change", "back_in_stock", "title_edit", "new_sku", "removed_sku"} <= types


def test_demo_seed_and_streamlit_app():
    payload, history = _build_demo_seed()
    assert payload.analysis_mode == "demo_seed"
    assert len(payload.products) == 10
    assert len(history) == 5

    # Verify the Streamlit app renders cleanly without exceptions
    app_path = Path(__file__).resolve().parent.parent / "app.py"
    at = AppTest.from_file(str(app_path))
    at.run(timeout=15)
    assert not at.exception
    assert len(at.metric) >= 4


def test_onboarding_keyword_derivation():
    keywords = derive_keywords("Minimalist 10% Vitamin C Face Serum, 30ml")
    assert "minimalist" in keywords
    assert "vitamin" in keywords
    assert "serum" in keywords
    assert "face" not in keywords  # generic stopword
    assert "10%" in build_search_query("Minimalist 10% Vitamin C Face Serum, 30ml", keywords)


def test_personalized_insight_matches_your_product():
    products = [
        _make_product("sku-1", "Minimalist 10% Vitamin C Face Serum, 30ml", price=599.0, image_count=3),
        _make_product("sku-2", "Some Other Brand Vitamin C Serum, 30ml", price=749.0, image_count=8),
    ]
    apply_rule_based_directives(products)
    profile = UserProfile(product_name="Minimalist 10% Vitamin C Face Serum, 30ml")
    insight = build_personalized_insight(products, compute_benchmarks(products), profile)
    assert insight.match_confidence == "exact"
    assert insight.your_product is not None
    assert insight.your_product.is_yours is True
    assert insight.rank == 2
    assert insight.score_gap > 0
    assert insight.price_vs_median_pct < 0
    assert any("image" in action.lower() for action in insight.priority_actions)

