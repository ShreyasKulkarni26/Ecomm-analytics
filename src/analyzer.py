from __future__ import annotations

import json
import logging
import os
import re
from collections import Counter
from typing import Optional

import numpy as np

from src.models import CategoryBenchmarks, ListingDirectives, ProductSnapshot

logger = logging.getLogger(__name__)

STOPWORDS = {
    "the", "and", "for", "with", "from", "that", "this", "your", "into",
    "pack", "size", "free", "new", "best", "all", "skin", "face", "care",
    "ml", "gm", "g", "oz", "of", "in", "to", "a", "an", "on", "by", "or",
}

BENEFIT_TERMS = {
    "sensitive", "clinically", "dermatologist", "tested", "fragrance-free",
    "paraben-free", "vegan", "cruelty-free", "non-comedogenic", "how to use",
    "ingredients", "results", "spf", "glow", "brighten", "dark spots",
}


def _tokenize_title(title: str) -> list[str]:
    words = re.findall(r"[a-zA-Z0-9%]+", title.lower())
    return [w for w in words if len(w) > 2 and w not in STOPWORDS]


def compute_benchmarks(products: list[ProductSnapshot]) -> CategoryBenchmarks:
    if not products:
        return CategoryBenchmarks(
            sku_count=0,
            median_price=0,
            p25_price=0,
            p75_price=0,
            avg_discount_pct=0,
            avg_image_count=0,
            avg_title_chars=0,
            avg_word_count=0,
        )

    prices = np.array([p.price for p in products], dtype=float)
    discounts = [p.discount_pct for p in products]
    img_counts = [p.image_count for p in products]
    title_lens = [len(p.title) for p in products]
    word_counts = [p.word_count for p in products]

    kw_counter: Counter[str] = Counter()
    tag_counter: Counter[str] = Counter()
    for p in products:
        kw_counter.update(set(_tokenize_title(p.title)))
        tag_counter.update(p.creative_tags)

    top_keywords = [
        {"keyword": kw, "count": count}
        for kw, count in kw_counter.most_common(12)
    ]
    creative_tag_counts = [
        {"tag": tag, "count": count}
        for tag, count in tag_counter.most_common(10)
    ]

    median_price = float(np.median(prices))
    p25_price = float(np.percentile(prices, 25))
    p75_price = float(np.percentile(prices, 75))
    avg_img = float(np.mean(img_counts))
    avg_title = float(np.mean(title_lens))
    avg_words = float(np.mean(word_counts))
    avg_disc = float(np.mean(discounts))

    top_kw_names = ", ".join(k["keyword"] for k in top_keywords[:4]) or "category terms"
    category_directives = [
        f"Gallery standard: Top tracked listings average {avg_img:.1f} images. "
        f"Aim for at least {max(5, int(round(avg_img)))} slides mixing studio hero, key ingredients, and usage proof.",
        f"Title pattern: Average length is {avg_title:.0f} characters. "
        f"Front-load high-frequency tokens ({top_kw_names}) before mobile truncation around 60–70 chars.",
        f"Description depth: Leaders average {avg_words:.0f} words. "
        f"Include explicit skin/use-case fit, key actives/specs, and a short 'How to use' block.",
        f"Pricing sweet spot: Middle 50% of listings sit between {p25_price:.0f} and {p75_price:.0f} "
        f"(median {median_price:.0f}), with an average visible discount of {avg_disc:.1f}%.",
    ]

    return CategoryBenchmarks(
        sku_count=len(products),
        median_price=round(median_price, 2),
        p25_price=round(p25_price, 2),
        p75_price=round(p75_price, 2),
        avg_discount_pct=round(avg_disc, 1),
        avg_image_count=round(avg_img, 1),
        avg_title_chars=round(avg_title, 1),
        avg_word_count=round(avg_words, 1),
        top_title_keywords=top_keywords,
        creative_tag_counts=creative_tag_counts,
        category_directives=category_directives,
    )


def _infer_creative_tags(p: ProductSnapshot) -> list[str]:
    if p.creative_tags:
        return p.creative_tags
    tags: list[str] = []
    if p.image_count >= 1:
        tags.append("studio_hero")
    if p.image_count >= 3:
        tags.append("ingredient_callout")
    if p.image_count >= 5:
        tags.append("how_to_use")
    if p.image_count >= 6:
        tags.append("before_after_or_social_proof")
    if p.image_count >= 7:
        tags.append("comparison_chart")
    return tags or ["missing_gallery"]


def apply_rule_based_directives(
    products: list[ProductSnapshot],
) -> list[ProductSnapshot]:
    """Deterministic zero-cost analyzer that runs with no API keys."""
    for p in products:
        p.creative_tags = _infer_creative_tags(p)

    benchmarks = compute_benchmarks(products)
    top_kw_set = [str(k["keyword"]) for k in benchmarks.top_title_keywords[:6]]

    for p in products:
        # Creative directive
        if p.image_count < max(5, benchmarks.avg_image_count - 0.5):
            creative_msg = (
                f"Only {p.image_count} images vs. {benchmarks.avg_image_count:.1f} category avg. "
                "Add ingredient/spec callout and usage-step infographics."
            )
        elif p.image_count < 7:
            creative_msg = (
                f"Solid gallery ({p.image_count} images). Test adding a side-by-side comparison "
                "or texture/scale close-up slide to lift conversion."
            )
        else:
            creative_msg = (
                f"Strong gallery depth ({p.image_count} images). Audit slide 2–3 readability on mobile."
            )

        # Title directive
        present_tokens = set(_tokenize_title(p.title))
        missing_kw = [kw for kw in top_kw_set if kw not in present_tokens]
        title_len = len(p.title)
        if title_len < 40:
            title_msg = (
                f"Short title ({title_len} chars). Add core attribute/size tokens"
                + (f" such as {', '.join(missing_kw[:3])}." if missing_kw else ".")
            )
        elif title_len > 95:
            title_msg = (
                f"Long title ({title_len} chars) risks mobile truncation. Move key benefit + size into first 65 chars."
            )
        elif missing_kw:
            title_msg = (
                f"Good length ({title_len} chars), but missing common category keywords: {', '.join(missing_kw[:3])}."
            )
        else:
            title_msg = f"Well-structured title ({title_len} chars) covering top category terms."

        # Description directive
        desc_lower = p.description_text.lower()
        found_benefits = [t for t in BENEFIT_TERMS if t in desc_lower]
        if p.word_count < max(60, benchmarks.avg_word_count * 0.7):
            desc_msg = (
                f"Thin copy ({p.word_count} words vs. {benchmarks.avg_word_count:.0f} avg). "
                "Expand with scannable bullets covering benefits, suitability, and usage."
            )
        elif len(found_benefits) < 3:
            desc_msg = (
                "Copy lacks objection-handling signals (e.g., dermatologist tested, sensitive-skin fit, or 'How to use')."
            )
        else:
            desc_msg = (
                f"Comprehensive description ({p.word_count} words) with {len(found_benefits)} trust/usage cues."
            )

        # Pricing directive
        if benchmarks.median_price > 0:
            pct_vs_med = ((p.price - benchmarks.median_price) / benchmarks.median_price) * 100
        else:
            pct_vs_med = 0.0

        if p.price < benchmarks.p25_price:
            pricing_msg = (
                f"Budget tier ({pct_vs_med:+.1f}% vs. median). Highlight value-per-ml or bundle upsells to protect margin."
            )
        elif p.price > benchmarks.p75_price:
            pricing_msg = (
                f"Premium tier ({pct_vs_med:+.1f}% vs. median). Ensure creatives justify price gap via proof/clinical claims."
            )
        elif p.discount_pct == 0 and benchmarks.avg_discount_pct >= 12:
            pricing_msg = (
                f"Mid-tier price with no visible discount (category avg {benchmarks.avg_discount_pct:.1f}% off). "
                "Consider a coupon/bundle offer."
            )
        else:
            pricing_msg = (
                f"Positioned near category median ({pct_vs_med:+.1f}%) with {p.discount_pct:.1f}% visible discount."
            )

        p.directives = ListingDirectives(
            creative=creative_msg,
            title=title_msg,
            description=desc_msg,
            pricing=pricing_msg,
        )

        # Composite score (0–100)
        img_score = min(30, int((p.image_count / max(benchmarks.avg_image_count, 5)) * 25))
        title_score = 25 if 45 <= title_len <= 90 else 15
        desc_score = min(25, int((p.word_count / max(benchmarks.avg_word_count, 80)) * 20) + min(5, len(found_benefits)))
        stock_score = 20 if p.in_stock else 5
        p.score = max(10, min(100, img_score + title_score + desc_score + stock_score))

    return products


def enrich_with_gemini(
    products: list[ProductSnapshot],
    api_key: Optional[str] = None,
    max_skus: int = 8,
) -> bool:
    """
    Optional multimodal enrichment using Gemini API free tier.
    Returns True if enrichment ran, False otherwise.
    """
    key = api_key or os.getenv("GEMINI_API_KEY")
    if not key:
        return False

    try:
        from google import genai
    except ImportError:
        logger.warning("google-genai not installed; skipping LLM enrichment.")
        return False

    client = genai.Client(api_key=key)
    enriched_count = 0

    for p in products[:max_skus]:
        prompt = (
            "You are an e-commerce conversion specialist. Analyze this product listing and return "
            "ONLY valid JSON with keys: creative, title, description, pricing (each a crisp 1-sentence directive).\n"
            f"Title: {p.title}\n"
            f"Price: {p.price} {p.currency} (MRP: {p.mrp}, Discount: {p.discount_pct}%)\n"
            f"Image count: {p.image_count}\n"
            f"Description excerpt: {p.description_text[:600]}\n"
        )
        try:
            response = client.models.generate_content(
                model="gemini-2.5-flash",
                contents=prompt,
            )
            raw = (response.text or "").strip()
            raw = raw.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
            parsed = json.loads(raw)
            p.directives = ListingDirectives(
                creative=str(parsed.get("creative", p.directives.creative)),
                title=str(parsed.get("title", p.directives.title)),
                description=str(parsed.get("description", p.directives.description)),
                pricing=str(parsed.get("pricing", p.directives.pricing)),
            )
            enriched_count += 1
        except Exception as exc:
            logger.warning("Gemini enrichment failed for %s: %s", p.sku_id, exc)

    return enriched_count > 0
