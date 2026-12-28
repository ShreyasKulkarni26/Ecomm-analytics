"""Turn a plain-language product onboarding into a personalized scorecard."""

from __future__ import annotations

import re
from urllib.parse import urlparse

from src.analyzer import _tokenize_title
from src.models import CategoryBenchmarks, PersonalizedInsight, ProductSnapshot, UserProfile

GENERIC_WORDS = {"the", "and", "for", "with", "of", "in", "to", "a", "an", "on", "by", "or"}


def _name_tokens(text: str) -> set[str]:
    return {
        t for t in re.findall(r"[a-zA-Z0-9%]+", text.lower())
        if len(t) > 1 and t not in GENERIC_WORDS
    }


def _normalized_url(url: str) -> str:
    parsed = urlparse(url)
    return f"{parsed.netloc.lower().replace('www.', '')}{parsed.path.rstrip('/')}"


def find_your_product(
    products: list[ProductSnapshot], profile: UserProfile
) -> tuple[ProductSnapshot | None, str]:
    """Mark the user's own listing among discovered products and report confidence."""
    for p in products:
        p.is_yours = False

    if not products:
        return None, "none"

    target = _normalized_url(profile.product_url) if profile.product_url else ""
    if target:
        for p in products:
            if _normalized_url(p.source_url) == target:
                p.is_yours = True
                return p, "exact"

    wanted = _name_tokens(profile.product_name)
    if not wanted:
        return None, "none"

    scored: list[tuple[float, ProductSnapshot]] = []
    for p in products:
        have = _name_tokens(p.title) | _name_tokens(urlparse(p.source_url).path.replace("-", " "))
        overlap = len(wanted & have)
        containment = overlap / len(wanted)
        scored.append((containment, p))

    containment, best = max(scored, key=lambda x: x[0])
    if containment >= 0.6:
        best.is_yours = True
        return best, "exact" if containment >= 0.85 else "partial"
    return None, "none"


def build_personalized_insight(
    products: list[ProductSnapshot],
    benchmarks: CategoryBenchmarks,
    profile: UserProfile,
) -> PersonalizedInsight:
    """Compare the user's product with the discovered category and write priority fixes."""
    yours, confidence = find_your_product(products, profile)
    ranked = sorted(products, key=lambda p: (-p.score, p.rank))
    total = len(products)
    rank = ranked.index(yours) + 1 if yours else None
    gap = (ranked[0].score - yours.score) if (yours and ranked) else 0
    price_vs_median = (
        round(((yours.price - benchmarks.median_price) / benchmarks.median_price) * 100, 1)
        if (yours and benchmarks.median_price > 0)
        else 0.0
    )

    missing: list[str] = []
    if yours:
        own_tokens = set(_tokenize_title(yours.title)) | _name_tokens(yours.title)
        missing = [
            str(k["keyword"]) for k in benchmarks.top_title_keywords
            if str(k["keyword"]) not in own_tokens
        ][:5]

    currency = profile.currency or "INR"
    actions: list[str] = []
    if yours:
        if yours.image_count < benchmarks.avg_image_count:
            need = max(1, int(round(benchmarks.avg_image_count - yours.image_count)))
            actions.append(
                f"Add {need} more image(s): your gallery has {yours.image_count}, "
                f"vs {benchmarks.avg_image_count:.1f} category average. Prioritise ingredient callouts and usage steps."
            )
        else:
            actions.append(
                f"Your gallery ({yours.image_count} images) beats the {benchmarks.avg_image_count:.1f} average; "
                "check slide 2–3 readability on mobile."
            )
        if missing:
            actions.append(
                f"Work recurring category keywords into your title's first 65 chars: {', '.join(missing[:3])}."
            )
        else:
            actions.append("Your title already covers the top recurring category keywords.")
        if price_vs_median > 10:
            actions.append(
                f"You are {price_vs_median:+.1f}% above the {currency} {benchmarks.median_price:,.0f} median; "
                "back the gap with clinical proof, size clarity, or a bundle."
            )
        elif price_vs_median < -10:
            actions.append(
                f"You are {price_vs_median:+.1f}% below the {currency} {benchmarks.median_price:,.0f} median; "
                "highlight value-per-ml or protect margin with a multipack."
            )
        else:
            actions.append(
                f"Pricing sits near the {currency} {benchmarks.median_price:,.0f} median "
                f"({price_vs_median:+.1f}%); compete on proof and description depth."
            )
        if yours.word_count < max(60, benchmarks.avg_word_count * 0.7):
            actions.append(
                f"Expand your description: {yours.word_count} words vs {benchmarks.avg_word_count:.0f} average. "
                "Add suitability, key actives/specs, and a short 'How to use' block."
            )
    else:
        actions.append(
            "We could not match your exact listing automatically. Paste your product URL in "
            "'Change product' to unlock an exact side-by-side comparison."
        )
        top_kw = ", ".join(str(k["keyword"]) for k in benchmarks.top_title_keywords[:4])
        actions.append(
            f"Category title keywords to target: {top_kw or 'add your core product attributes'}. "
            "Front-load them in the first 65 characters."
        )
        actions.append(
            f"Benchmark to beat: {benchmarks.avg_image_count:.1f} images, "
            f"{benchmarks.avg_word_count:.0f} description words, "
            f"{currency} {benchmarks.median_price:,.0f} median price."
        )

    return PersonalizedInsight(
        match_confidence=confidence,  # type: ignore[arg-type]
        your_product=yours,
        rank=rank,
        total_competitors=max(0, total - 1),
        price_vs_median_pct=price_vs_median,
        score_gap=gap,
        missing_keywords=missing,
        priority_actions=actions,
    )
