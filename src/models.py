from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional

from pydantic import BaseModel, Field


class UserProfile(BaseModel):
    """Saved onboarding profile that drives automatic discovery and refreshes."""

    product_name: str
    product_url: str = ""
    keywords: list[str] = Field(default_factory=list)
    category_name: str = ""
    currency: str = "INR"
    sources: list[str] = Field(default_factory=list)
    created_at: str = ""
    updated_at: str = ""


class PersonalizedInsight(BaseModel):
    """Your product compared against the discovered category."""

    match_confidence: Literal["exact", "partial", "none"] = "none"
    your_product: Optional[ProductSnapshot] = None
    rank: Optional[int] = None
    total_competitors: int = 0
    price_vs_median_pct: float = 0.0
    score_gap: int = 0
    missing_keywords: list[str] = Field(default_factory=list)
    priority_actions: list[str] = Field(default_factory=list)


class ListingDirectives(BaseModel):
    creative: str = Field(..., description="Actionable visual/gallery improvement")
    title: str = Field(..., description="Actionable product title optimization")
    description: str = Field(..., description="Actionable copy/bullet optimization")
    pricing: str = Field(..., description="Actionable pricing or promo insight")


class ProductSnapshot(BaseModel):
    sku_id: str
    source_store: str
    source_url: str
    captured_at: str
    rank: int
    title: str
    vendor: str = ""
    product_type: str = ""
    price: float
    mrp: Optional[float] = None
    discount_pct: float = 0.0
    currency: str = "INR"
    in_stock: bool = True
    rating: Optional[float] = None
    review_count: Optional[int] = None
    extraction_method: str = "shopify_json"
    description_text: str = ""
    word_count: int = 0
    image_count: int = 0
    image_urls: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    creative_tags: list[str] = Field(default_factory=list)
    is_yours: bool = False
    score: int = 0
    directives: ListingDirectives = Field(
        default_factory=lambda: ListingDirectives(
            creative="Audit gallery completeness.",
            title="Review keyword placement.",
            description="Add structured benefits and FAQs.",
            pricing="Benchmark against category median.",
        )
    )


class ChangeEvent(BaseModel):
    sku_id: str
    title: str
    change_type: Literal[
        "price_drop",
        "price_increase",
        "stock_out",
        "back_in_stock",
        "title_edit",
        "image_change",
        "new_sku",
        "removed_sku",
    ]
    old_value: Optional[str] = None
    new_value: Optional[str] = None
    delta_pct: Optional[float] = None


class CategoryBenchmarks(BaseModel):
    sku_count: int
    median_price: float
    p25_price: float
    p75_price: float
    avg_discount_pct: float
    avg_image_count: float
    avg_title_chars: float
    avg_word_count: float
    top_title_keywords: list[dict[str, int | str]] = Field(default_factory=list)
    creative_tag_counts: list[dict[str, int | str]] = Field(default_factory=list)
    category_directives: list[str] = Field(default_factory=list)


class DashboardPayload(BaseModel):
    category_name: str
    generated_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    analysis_mode: Literal["rules_only", "rules_plus_gemini", "demo_seed"] = "rules_only"
    benchmarks: CategoryBenchmarks
    changes: list[ChangeEvent] = Field(default_factory=list)
    products: list[ProductSnapshot] = Field(default_factory=list)
    profile: Optional[UserProfile] = None
    personalized: Optional[PersonalizedInsight] = None
