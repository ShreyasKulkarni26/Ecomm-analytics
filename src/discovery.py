"""Automatic product discovery from public storefront search pages.

Given a product name or a few keywords, this module finds candidate product
pages on the open web so the user never has to edit a YAML watchlist.
"""

from __future__ import annotations

import logging
import re
from typing import Callable, Optional
from urllib.parse import quote_plus, urljoin, urlparse

import httpx
from bs4 import BeautifulSoup
from pydantic import BaseModel

logger = logging.getLogger(__name__)

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-IN,en;q=0.9",
}

STOPWORDS = {
    "the", "and", "for", "with", "from", "that", "this", "your", "into",
    "pack", "size", "free", "new", "best", "all", "skin", "face", "care",
    "buy", "online", "price", "product", "shop", "ml", "gm", "g",
    "oz", "of", "in", "to", "a", "an", "on", "by", "or",
}

# Each provider: (name, currency, search page builder, product link selector/filter)
PROVIDERS: dict[str, tuple[str, str, Callable[[str], str], Callable[[str], bool], str]] = {
    "flipkart": (
        "Flipkart",
        "INR",
        lambda q: f"https://www.flipkart.com/search?q={quote_plus(q)}",
        lambda path: "/p/itm" in path,
        "https://www.flipkart.com",
    ),
    "healthkart": (
        "HealthKart",
        "INR",
        lambda q: f"https://www.healthkart.com/search?query={quote_plus(q)}",
        lambda path: bool(re.search(r"/(sv|pk)/[^/]+/(SP|PA)-\d+", path)),
        "https://www.healthkart.com",
    ),
    "cultbeauty": (
        "Cult Beauty",
        "GBP",
        lambda q: f"https://www.cultbeauty.co.uk/search?q={quote_plus(q)}",
        lambda path: bool(re.search(r"^/p/[^/]+/\d+/?$", path)),
        "https://www.cultbeauty.co.uk",
    ),
    "lookfantastic": (
        "Lookfantastic",
        "GBP",
        lambda q: f"https://www.lookfantastic.com/search?q={quote_plus(q)}",
        lambda path: bool(re.search(r"^/p/[^/]+/\d+/?$", path)),
        "https://www.lookfantastic.com",
    ),
    "skinstore": (
        "SkinStore",
        "USD",
        lambda q: f"https://www.skinstore.com/search?q={quote_plus(q)}",
        lambda path: bool(re.search(r"^/p/[^/]+/\d+/?$", path)),
        "https://www.skinstore.com",
    ),
}


class DiscoveredListing(BaseModel):
    url: str
    store: str
    title_hint: str = ""
    currency: str = "INR"
    provider: str = ""


def derive_keywords(product_name: str) -> list[str]:
    """Extract meaningful search keywords from whatever the user typed."""
    tokens = re.findall(r"[a-zA-Z0-9%]+", product_name.lower())
    keywords = [t for t in tokens if len(t) > 2 and t not in STOPWORDS]
    return list(dict.fromkeys(keywords))[:8]


def build_search_query(product_name: str, keywords: Optional[list[str]] = None) -> str:
    """Produce a compact, product-focused web search query."""
    tokens = re.findall(r"[a-zA-Z0-9%]+", product_name.lower())
    words = [t for t in tokens if len(t) > 1 and t not in STOPWORDS] or (keywords or [])
    if not words:
        return product_name.strip()
    return " ".join(words[:9])


def _clean_url(url: str) -> str:
    parsed = urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path}"


def _search_provider(key: str, query: str, max_urls: int = 10) -> list[DiscoveredListing]:
    store, currency, url_builder, path_match, base = PROVIDERS[key]
    url = url_builder(query)
    try:
        resp = httpx.get(url, headers=HEADERS, timeout=20.0, follow_redirects=True)
        resp.raise_for_status()
    except Exception as exc:
        logger.warning("Discovery search failed on %s: %s", store, exc)
        return []

    soup = BeautifulSoup(resp.text, "html.parser")
    found: list[DiscoveredListing] = []
    seen: set[str] = set()
    for anchor in soup.find_all("a", href=True):
        raw = str(anchor["href"])
        path = urlparse(raw).path
        if not path_match(path):
            continue
        full = _clean_url(urljoin(base, raw))
        if full in seen:
            continue
        seen.add(full)
        found.append(
            DiscoveredListing(
                url=full,
                store=store,
                title_hint=anchor.get_text(" ", strip=True)[:180],
                currency=currency,
                provider=key,
            )
        )
        if len(found) >= max_urls:
            break
    logger.info("Discovered %d candidate URLs from %s", len(found), store)
    return found


def search_shopify_store(domain: str, query: str, max_urls: int = 10) -> list[DiscoveredListing]:
    """Optional Shopify storefront discovery via /search/suggest.json."""
    clean = domain.replace("https://", "").replace("http://", "").strip("/")
    url = f"https://{clean}/search/suggest.json?q={quote_plus(query)}&resources[type]=product&resources[limit]={max_urls}"
    try:
        resp = httpx.get(url, headers=HEADERS, timeout=15.0, follow_redirects=True)
        resp.raise_for_status()
        products = resp.json().get("resources", {}).get("results", {}).get("products", [])
    except Exception as exc:
        logger.warning("Shopify suggestion search failed for %s: %s", clean, exc)
        return []
    return [
        DiscoveredListing(
            url=_clean_url(urljoin(f"https://{clean}", str(p.get("url", "")))),
            store=clean,
            title_hint=str(p.get("title", ""))[:180],
            currency="",
            provider="shopify",
        )
        for p in products
        if p.get("url") and len(p.get("url", "")) > 5
    ]


def _relevance(listing: DiscoveredListing, tokens: list[str]) -> int:
    if not tokens:
        return 1
    haystack = f"{listing.title_hint} {urlparse(listing.url).path}".lower()
    return sum(1 for t in tokens if t in haystack)


def discover_product_urls(
    product_name: str,
    keywords: Optional[list[str]] = None,
    currency: str = "INR",
    max_urls: int = 12,
    shopify_domains: Optional[list[str]] = None,
) -> tuple[list[DiscoveredListing], str]:
    """Discover product pages across public catalogs for a plain-language product name."""
    words = keywords or derive_keywords(product_name)
    query = build_search_query(product_name, words)
    currency = (currency or "INR").upper()

    provider_keys = {
        "INR": ["flipkart", "healthkart"],
        "GBP": ["cultbeauty", "lookfantastic"],
        "USD": ["skinstore", "lookfantastic"],
    }.get(currency, ["flipkart", "healthkart", "cultbeauty"])

    candidates: list[DiscoveredListing] = []
    for key in provider_keys:
        candidates.extend(_search_provider(key, query, max_urls=12))
    for domain in shopify_domains or []:
        candidates.extend(search_shopify_store(domain, query, max_urls=8))

    # Keep relevant, unique URLs and cap per storefront for diversity.
    unique: dict[str, DiscoveredListing] = {}
    for item in candidates:
        if not item.url.startswith("http"):
            continue
        if item.url not in unique or _relevance(item, words) > _relevance(unique[item.url], words):
            unique[item.url] = item

    ranked = sorted(unique.values(), key=lambda x: _relevance(x, words), reverse=True)
    min_relevance = max(1, round(len(words) * 0.4)) if words else 1
    selected: list[DiscoveredListing] = []
    per_store: dict[str, int] = {}
    for item in ranked:
        if _relevance(item, words) < min_relevance:
            continue
        if per_store.get(item.store, 0) >= max(3, max_urls // 2):
            continue
        selected.append(item)
        per_store[item.store] = per_store.get(item.store, 0) + 1
        if len(selected) >= max_urls:
            break

    logger.info("Auto-discovery query=%r selected=%d", query, len(selected))
    return selected, query
