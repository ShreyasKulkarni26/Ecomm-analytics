import { tokenizeTitle } from "./analyzer";
import type { CategoryBenchmarks, PersonalizedInsight, ProductSnapshot, UserProfile } from "./types";

const GENERIC = new Set(["the", "and", "for", "with", "of", "in", "to", "a", "an", "on", "by", "or"]);

function nameTokens(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-zA-Z0-9%]+/g) ?? []).filter((t) => t.length > 1 && !GENERIC.has(t)),
  );
}

function normalizedUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return url;
  }
}

export function findYourProduct(
  products: ProductSnapshot[],
  profile: UserProfile,
): { product: ProductSnapshot | null; confidence: "exact" | "partial" | "none" } {
  for (const p of products) p.is_yours = false;
  if (!products.length) return { product: null, confidence: "none" };

  const target = profile.product_url ? normalizedUrl(profile.product_url) : "";
  if (target) {
    const hit = products.find((p) => normalizedUrl(p.source_url) === target);
    if (hit) {
      hit.is_yours = true;
      return { product: hit, confidence: "exact" };
    }
  }

  const wanted = nameTokens(profile.product_name);
  if (!wanted.size) return { product: null, confidence: "none" };

  let best: ProductSnapshot | null = null;
  let bestScore = 0;
  for (const p of products) {
    let path = "";
    try {
      path = new URL(p.source_url).pathname.replace(/-/g, " ");
    } catch {
      path = "";
    }
    const have = new Set([...nameTokens(p.title), ...nameTokens(path)]);
    let overlap = 0;
    for (const t of wanted) if (have.has(t)) overlap++;
    const containment = overlap / wanted.size;
    if (containment > bestScore) {
      bestScore = containment;
      best = p;
    }
  }
  if (best && bestScore >= 0.6) {
    best.is_yours = true;
    return { product: best, confidence: bestScore >= 0.85 ? "exact" : "partial" };
  }
  return { product: null, confidence: "none" };
}

export function buildPersonalizedInsight(
  products: ProductSnapshot[],
  benchmarks: CategoryBenchmarks,
  profile: UserProfile,
): PersonalizedInsight {
  const { product: yours, confidence } = findYourProduct(products, profile);
  const ranked = [...products].sort((a, b) => b.score - a.score || a.rank - b.rank);
  const rank = yours ? ranked.indexOf(yours) + 1 : null;
  const gap = yours && ranked.length ? ranked[0].score - yours.score : 0;
  const currency = profile.currency || "INR";
  const priceVsMedian =
    yours && benchmarks.median_price > 0
      ? Math.round(((yours.price - benchmarks.median_price) / benchmarks.median_price) * 1000) / 10
      : 0;

  let missing: string[] = [];
  if (yours) {
    const ownTokens = new Set([...tokenizeTitle(yours.title), ...nameTokens(yours.title)]);
    missing = benchmarks.top_title_keywords
      .filter((k) => !ownTokens.has(k.keyword))
      .slice(0, 5)
      .map((k) => k.keyword);
  }

  const actions: string[] = [];
  if (yours) {
    if (yours.image_count < benchmarks.avg_image_count) {
      const need = Math.max(1, Math.round(benchmarks.avg_image_count - yours.image_count));
      actions.push(
        `Add ${need} more image(s): your gallery has ${yours.image_count}, vs ${benchmarks.avg_image_count.toFixed(1)} category average. Prioritise ingredient callouts and usage steps.`,
      );
    } else {
      actions.push(
        `Your gallery (${yours.image_count} images) beats the ${benchmarks.avg_image_count.toFixed(1)} average; check slide 2–3 readability on mobile.`,
      );
    }
    actions.push(
      missing.length
        ? `Work recurring category keywords into your title's first 65 chars: ${missing.slice(0, 3).join(", ")}.`
        : "Your title already covers the top recurring category keywords.",
    );
    if (priceVsMedian > 10) {
      actions.push(
        `You are ${priceVsMedian >= 0 ? "+" : ""}${priceVsMedian.toFixed(1)}% above the ${currency} ${benchmarks.median_price.toLocaleString("en-IN", { maximumFractionDigits: 0 })} median; back the gap with clinical proof, size clarity, or a bundle.`,
      );
    } else if (priceVsMedian < -10) {
      actions.push(
        `You are ${priceVsMedian.toFixed(1)}% below the ${currency} ${benchmarks.median_price.toLocaleString("en-IN", { maximumFractionDigits: 0 })} median; highlight value-per-ml or protect margin with a multipack.`,
      );
    } else {
      actions.push(
        `Pricing sits near the ${currency} ${benchmarks.median_price.toLocaleString("en-IN", { maximumFractionDigits: 0 })} median (${priceVsMedian >= 0 ? "+" : ""}${priceVsMedian.toFixed(1)}%); compete on proof and description depth.`,
      );
    }
    if (yours.word_count < Math.max(60, benchmarks.avg_word_count * 0.7)) {
      actions.push(
        `Expand your description: ${yours.word_count} words vs ${benchmarks.avg_word_count.toFixed(0)} average. Add suitability, key actives/specs, and a short 'How to use' block.`,
      );
    }
  } else {
    actions.push(
      "We could not match your exact listing automatically. Paste your product URL in 'Change product' to unlock an exact side-by-side comparison.",
    );
    const topKw = benchmarks.top_title_keywords.slice(0, 4).map((k) => k.keyword).join(", ");
    actions.push(
      `Category title keywords to target: ${topKw || "add your core product attributes"}. Front-load them in the first 65 characters.`,
    );
    actions.push(
      `Benchmark to beat: ${benchmarks.avg_image_count.toFixed(1)} images, ${benchmarks.avg_word_count.toFixed(0)} description words, ${currency} ${benchmarks.median_price.toLocaleString("en-IN", { maximumFractionDigits: 0 })} median price.`,
    );
  }

  return {
    match_confidence: confidence,
    your_product: yours,
    rank,
    total_competitors: Math.max(0, products.length - 1),
    price_vs_median_pct: priceVsMedian,
    score_gap: gap,
    missing_keywords: missing,
    priority_actions: actions,
  };
}
