from __future__ import annotations

import hashlib
import html
import json
import logging
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any, Optional
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

from src.models import ProductSnapshot

logger = logging.getLogger(__name__)

TAG_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"\s+")
PRICE_NUM_RE = re.compile(r"(\d[\d,]*(?:\.\d{1,2})?)")

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (compatible; EcomCategoryIntelBot/1.1; "
        "+https://github.com/your-username/ecom-category-intel)"
    ),
    "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-IN,en;q=0.9",
}


def strip_html(raw: str) -> str:
    if not raw:
        return ""
    text = TAG_RE.sub(" ", raw)
    text = html.unescape(text)
    return WHITESPACE_RE.sub(" ", text).strip()


def _parse_price(value: Any) -> Optional[float]:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value) if value > 0 else None
    text = str(value).strip()
    match = PRICE_NUM_RE.search(text)
    if not match:
        return None
    try:
        parsed = float(match.group(1).replace(",", ""))
        return parsed if parsed > 0 else None
    except ValueError:
        return None


def _matches_keywords(text: str, keywords: list[str]) -> bool:
    if not keywords:
        return True
    haystack = text.lower()
    return any(kw.lower() in haystack for kw in keywords)


def _fetch_url(url: str, delay_seconds: float = 1.5, retries: int = 2) -> httpx.Response:
    """Polite HTTP GET with backoff that respects 429/503 Retry-After."""
    last_exc: Optional[Exception] = None
    for attempt in range(retries + 1):
        try:
            wait = delay_seconds if attempt == 0 else delay_seconds * (attempt + 1)
            time.sleep(wait)
            with httpx.Client(
                headers=DEFAULT_HEADERS, timeout=20.0, follow_redirects=True
            ) as client:
                resp = client.get(url)
                if resp.status_code in (429, 503):
                    retry_after = resp.headers.get("retry-after", "")
                    try:
                        wait = max(float(retry_after), wait * 2)
                    except ValueError:
                        wait = wait * 3
                    resp.close()
                    raise httpx.HTTPStatusError(
                        f"Rate limited ({resp.status_code}) by {urlparse(url).netloc}; retry after {wait:.0f}s",
                        request=resp.request,
                        response=resp,
                    )
                resp.raise_for_status()
                return resp
        except Exception as exc:
            last_exc = exc
            logger.warning("Attempt %d failed for %s: %s", attempt + 1, url, exc)
            if attempt < retries and isinstance(exc, httpx.HTTPStatusError):
                status = exc.response.status_code
                if status in (400, 401, 403, 404, 410):
                    break  # Retrying a hard rejection only wastes time.
                time.sleep(min(delay_seconds * (attempt + 1) * 2, 12))
    assert last_exc is not None
    raise last_exc


# ---------------------------------------------------------------------------
# 1. Shopify Bulk Endpoint Connector (/products.json)
# ---------------------------------------------------------------------------

def scrape_shopify_store(
    store_name: str,
    domain: str,
    keywords: list[str],
    currency: str = "INR",
    max_products: int = 15,
    delay_seconds: float = 1.5,
) -> list[ProductSnapshot]:
    """Fetch public products from a Shopify store's /products.json endpoint."""
    clean_domain = domain.replace("https://", "").replace("http://", "").strip("/")
    url = f"https://{clean_domain}/products.json?limit=50"
    captured_at = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    logger.info("Fetching Shopify feed: %s (%s)", store_name, url)
    resp = _fetch_url(url, delay_seconds=delay_seconds)
    if "json" not in resp.headers.get("content-type", "").lower():
        raise ValueError(
            f"{clean_domain} did not return Shopify JSON at /products.json "
            "(it may not be a Shopify store or may be serving an HTML fallback)."
        )
    payload = resp.json()
    if not isinstance(payload, dict) or "products" not in payload:
        raise ValueError(f"Unexpected Shopify feed payload from {clean_domain}.")

    raw_products = payload.get("products", [])
    snapshots: list[ProductSnapshot] = []

    for item in raw_products:
        filter_text = " ".join(
            [
                str(item.get("title", "")),
                str(item.get("product_type", "")),
                " ".join(item.get("tags", []) or []),
            ]
        )
        if not _matches_keywords(filter_text, keywords):
            continue

        variants = item.get("variants") or []
        if not variants:
            continue

        first_variant = variants[0]
        price = _parse_price(first_variant.get("price"))
        if price is None:
            continue

        mrp_raw = _parse_price(first_variant.get("compare_at_price"))
        mrp = mrp_raw if (mrp_raw and mrp_raw > price) else None
        discount_pct = round(((mrp - price) / mrp) * 100, 1) if mrp else 0.0
        in_stock = any(bool(v.get("available", True)) for v in variants)
        body_text = strip_html(item.get("body_html", ""))
        images = [img.get("src", "") for img in (item.get("images") or []) if img.get("src")]
        handle = item.get("handle", "")

        snapshots.append(
            ProductSnapshot(
                sku_id=f"{clean_domain}-{item.get('id', handle)}",
                source_store=store_name,
                source_url=f"https://{clean_domain}/products/{handle}"
                if handle
                else f"https://{clean_domain}",
                captured_at=captured_at,
                rank=len(snapshots) + 1,
                title=str(item.get("title", "")).strip(),
                vendor=str(item.get("vendor", store_name)).strip(),
                product_type=str(item.get("product_type", "")).strip(),
                price=round(price, 2),
                mrp=round(mrp, 2) if mrp else None,
                discount_pct=discount_pct,
                currency=currency,
                in_stock=in_stock,
                extraction_method="shopify_json",
                description_text=body_text,
                word_count=len(body_text.split()),
                image_count=len(images),
                image_urls=images[:10],
                tags=[str(t).strip() for t in (item.get("tags") or [])][:12],
            )
        )

        if len(snapshots) >= max_products:
            break

    logger.info("Extracted %d products from %s (shopify_json)", len(snapshots), store_name)
    return snapshots


# ---------------------------------------------------------------------------
# 2. Universal Layered Extractor (JSON-LD -> OpenGraph -> __NEXT_DATA__)
# ---------------------------------------------------------------------------

def _iter_jsonld_objects(data: Any):
    """Recursively yield dict nodes from JSON-LD payloads including @graph."""
    if isinstance(data, list):
        for item in data:
            yield from _iter_jsonld_objects(item)
    elif isinstance(data, dict):
        yield data
        if "@graph" in data:
            yield from _iter_jsonld_objects(data["@graph"])
        if "hasVariant" in data:
            yield from _iter_jsonld_objects(data["hasVariant"])


def _normalize_image_field(raw_img: Any, base_url: str) -> list[str]:
    urls: list[str] = []
    if isinstance(raw_img, str):
        urls.append(raw_img)
    elif isinstance(raw_img, dict):
        candidate = raw_img.get("url") or raw_img.get("contentUrl")
        if candidate:
            urls.append(str(candidate))
    elif isinstance(raw_img, list):
        for entry in raw_img:
            urls.extend(_normalize_image_field(entry, base_url))
    return [urljoin(base_url, u.strip()) for u in urls if u and str(u).strip()]


def _extract_from_jsonld(soup: BeautifulSoup, page_url: str) -> Optional[dict[str, Any]]:
    for script in soup.find_all("script", attrs={"type": re.compile(r"ld\+json", re.I)}):
        raw_text = script.string or script.get_text() or ""
        if not raw_text.strip():
            continue
        try:
            parsed = json.loads(raw_text)
        except json.JSONDecodeError:
            continue

        for node in _iter_jsonld_objects(parsed):
            node_type = node.get("@type", "")
            types = node_type if isinstance(node_type, list) else [node_type]
            if not any(t in ("Product", "ProductGroup", "IndividualProduct") for t in types):
                continue

            offers = node.get("offers")
            offer_node: dict[str, Any] = {}
            if isinstance(offers, list) and offers:
                offer_node = offers[0] if isinstance(offers[0], dict) else {}
            elif isinstance(offers, dict):
                offer_node = offers

            price = _parse_price(
                offer_node.get("price")
                or offer_node.get("lowPrice")
                or node.get("price")
            )
            high_price = _parse_price(offer_node.get("highPrice"))
            mrp = high_price if (high_price and price and high_price > price) else None

            availability = str(offer_node.get("availability", "")).lower()
            in_stock = "outofstock" not in availability and "discontinued" not in availability

            brand_raw = node.get("brand")
            vendor = ""
            if isinstance(brand_raw, dict):
                vendor = str(brand_raw.get("name", ""))
            elif isinstance(brand_raw, str):
                vendor = brand_raw

            agg = node.get("aggregateRating") or {}
            rating = _parse_price(agg.get("ratingValue")) if isinstance(agg, dict) else None
            review_count_raw = agg.get("reviewCount") or agg.get("ratingCount") if isinstance(agg, dict) else None
            try:
                review_count = int(float(review_count_raw)) if review_count_raw is not None else None
            except (TypeError, ValueError):
                review_count = None

            images = _normalize_image_field(node.get("image"), page_url)
            title = str(node.get("name", "")).strip()
            description = strip_html(str(node.get("description", "")))

            if title and price is not None:
                return {
                    "title": title,
                    "vendor": vendor,
                    "price": price,
                    "mrp": mrp,
                    "currency": str(offer_node.get("priceCurrency", "") or ""),
                    "in_stock": in_stock,
                    "description_text": description,
                    "image_urls": list(dict.fromkeys(images)),
                    "rating": rating,
                    "review_count": review_count,
                    "sku": str(node.get("sku", "") or ""),
                    "extraction_method": "json_ld",
                }
    return None


def _meta_content(soup: BeautifulSoup, *selectors: tuple[str, str]) -> str:
    for attr_name, attr_val in selectors:
        tag = soup.find("meta", attrs={attr_name: attr_val})
        if tag and tag.get("content"):
            return str(tag["content"]).strip()
    return ""


def _extract_from_opengraph(soup: BeautifulSoup, page_url: str) -> Optional[dict[str, Any]]:
    title = _meta_content(
        soup,
        ("property", "og:title"),
        ("name", "twitter:title"),
    ) or (soup.title.get_text(strip=True) if soup.title else "")

    price = _parse_price(
        _meta_content(
            soup,
            ("property", "product:price:amount"),
            ("property", "og:price:amount"),
            ("name", "price"),
            ("itemprop", "price"),
        )
    )
    currency = _meta_content(
        soup,
        ("property", "product:price:currency"),
        ("property", "og:price:currency"),
    )
    description = strip_html(
        _meta_content(
            soup,
            ("property", "og:description"),
            ("name", "description"),
        )
    )
    images = [
        urljoin(page_url, tag["content"].strip())
        for tag in soup.find_all("meta", attrs={"property": re.compile(r"og:image", re.I)})
        if tag.get("content")
    ]
    # Collect extra high-res product images if gallery tags exist
    for img in soup.select("img[src]"):
        src = str(img.get("src", "")).strip()
        if any(token in src.lower() for token in ("product", "uploads", "media", "cdn")):
            full = urljoin(page_url, src)
            if full not in images:
                images.append(full)
        if len(images) >= 10:
            break

    if title and price is not None:
        return {
            "title": title,
            "vendor": urlparse(page_url).netloc,
            "price": price,
            "mrp": None,
            "currency": currency,
            "in_stock": True,
            "description_text": description,
            "image_urls": list(dict.fromkeys(images))[:10],
            "rating": None,
            "review_count": None,
            "sku": "",
            "extraction_method": "opengraph_meta",
        }
    return None


def _extract_from_next_data(soup: BeautifulSoup, page_url: str) -> Optional[dict[str, Any]]:
    script = soup.find("script", attrs={"id": "__NEXT_DATA__"})
    if not script or not (script.string or script.get_text()):
        return None
    try:
        data = json.loads(script.string or script.get_text())
    except json.JSONDecodeError:
        return None

    # Walk JSON tree shallowly for dicts containing title/name + price
    stack = [data]
    while stack:
        node = stack.pop()
        if isinstance(node, dict):
            title = node.get("title") or node.get("name")
            price = _parse_price(node.get("price") or node.get("sellingPrice") or node.get("salePrice"))
            if isinstance(title, str) and len(title) > 5 and price is not None:
                mrp = _parse_price(node.get("mrp") or node.get("compareAtPrice") or node.get("originalPrice"))
                desc = strip_html(str(node.get("description", "")))
                images = _normalize_image_field(node.get("images") or node.get("image"), page_url)
                return {
                    "title": title.strip(),
                    "vendor": str(node.get("brand", urlparse(page_url).netloc)),
                    "price": price,
                    "mrp": mrp if (mrp and mrp > price) else None,
                    "currency": str(node.get("currency", "")),
                    "in_stock": bool(node.get("inStock", True)),
                    "description_text": desc,
                    "image_urls": list(dict.fromkeys(images))[:10],
                    "rating": _parse_price(node.get("rating")),
                    "review_count": None,
                    "sku": str(node.get("sku") or node.get("id") or ""),
                    "extraction_method": "next_data",
                }
            stack.extend(node.values())
        elif isinstance(node, list):
            stack.extend(node[:30])
    return None


def parse_product_html(
    html_text: str,
    page_url: str,
    store_name: str,
    default_currency: str = "INR",
    rank: int = 1,
) -> Optional[ProductSnapshot]:
    """Run layered free extraction (JSON-LD -> OpenGraph -> __NEXT_DATA__) on raw HTML."""
    soup = BeautifulSoup(html_text, "html.parser")
    extracted = (
        _extract_from_jsonld(soup, page_url)
        or _extract_from_opengraph(soup, page_url)
        or _extract_from_next_data(soup, page_url)
    )
    if not extracted:
        return None

    price = float(extracted["price"])
    mrp = extracted["mrp"]
    discount_pct = round(((mrp - price) / mrp) * 100, 1) if (mrp and mrp > price) else 0.0
    domain = urlparse(page_url).netloc or store_name
    sku_seed = extracted.get("sku") or hashlib.md5(page_url.encode("utf-8")).hexdigest()[:10]
    desc = extracted.get("description_text", "")
    images = extracted.get("image_urls", [])

    return ProductSnapshot(
        sku_id=f"{domain}-{sku_seed}",
        source_store=store_name,
        source_url=page_url,
        captured_at=datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        rank=rank,
        title=extracted["title"],
        vendor=extracted.get("vendor") or store_name,
        price=round(price, 2),
        mrp=round(mrp, 2) if mrp else None,
        discount_pct=discount_pct,
        currency=extracted.get("currency") or default_currency,
        in_stock=bool(extracted.get("in_stock", True)),
        rating=extracted.get("rating"),
        review_count=extracted.get("review_count"),
        extraction_method=extracted["extraction_method"],
        description_text=desc,
        word_count=len(desc.split()),
        image_count=len(images),
        image_urls=images[:10],
    )


def scrape_generic_product_url(
    url: str,
    store_name: str,
    currency: str = "INR",
    delay_seconds: float = 1.5,
    use_crawl4ai_fallback: bool = True,
    rank: int = 1,
) -> Optional[ProductSnapshot]:
    """
    Scrape any e-commerce product URL for free using layered HTML extraction,
    falling back to headless Crawl4AI (Playwright) if static HTTP misses structured data.
    """
    try:
        resp = _fetch_url(url, delay_seconds=delay_seconds)
        snapshot = parse_product_html(
            resp.text, page_url=url, store_name=store_name, default_currency=currency, rank=rank
        )
        if snapshot:
            return snapshot
    except Exception as exc:
        logger.warning("Static fetch failed for %s: %s", url, exc)

    if use_crawl4ai_fallback:
        rendered_html = _render_with_crawl4ai(url)
        if rendered_html:
            snapshot = parse_product_html(
                rendered_html,
                page_url=url,
                store_name=store_name,
                default_currency=currency,
                rank=rank,
            )
            if snapshot:
                snapshot.extraction_method = f"crawl4ai+{snapshot.extraction_method}"
                return snapshot

    logger.warning("No structured product data extracted from %s", url)
    return None


def _render_with_crawl4ai(url: str) -> Optional[str]:
    """Optional free open-source headless browser renderer (Playwright via Crawl4AI)."""
    try:
        import asyncio
        from crawl4ai import AsyncWebCrawler
    except ImportError:
        logger.info("crawl4ai not installed; skipping JS rendering fallback for %s", url)
        return None

    async def _run() -> Optional[str]:
        async with AsyncWebCrawler() as crawler:
            result = await crawler.arun(url=url)
            if result.success and result.html:
                return result.html
            return None

    try:
        return asyncio.run(_run())
    except Exception as exc:
        logger.warning("Crawl4AI fallback failed for %s: %s", url, exc)
        return None


def discover_urls_from_sitemap(
    sitemap_url: str,
    url_contains: str = "product",
    keywords: Optional[list[str]] = None,
    max_urls: int = 15,
    delay_seconds: float = 1.0,
) -> list[str]:
    """Discover product URLs automatically from any site's sitemap.xml."""
    resp = _fetch_url(sitemap_url, delay_seconds=delay_seconds)
    root = ET.fromstring(resp.content)
    urls: list[str] = []
    for elem in root.iter():
        if elem.tag.endswith("loc") and elem.text:
            candidate = elem.text.strip()
            if url_contains and url_contains.lower() not in candidate.lower():
                continue
            if keywords and not _matches_keywords(candidate, keywords):
                continue
            urls.append(candidate)
            if len(urls) >= max_urls:
                break
    logger.info("Discovered %d URLs from %s", len(urls), sitemap_url)
    return urls
