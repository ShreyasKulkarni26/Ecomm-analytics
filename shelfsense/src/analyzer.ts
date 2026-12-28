import type { CategoryBenchmarks, ProductSnapshot, ScoreBreakdown } from "./types";

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "your", "into",
  "pack", "size", "free", "new", "best", "all", "skin", "face", "care",
  "ml", "gm", "g", "oz", "of", "in", "to", "a", "an", "on", "by", "or",
]);

const BENEFIT_TERMS = [
  "sensitive", "clinically", "dermatologist", "tested", "fragrance-free",
  "paraben-free", "vegan", "cruelty-free", "non-comedogenic", "how to use",
  "ingredients", "results", "spf", "glow", "brighten", "dark spots",
];

export function tokenizeTitle(title: string): string[] {
  return (title.toLowerCase().match(/[a-zA-Z0-9%]+/g) ?? []).filter(
    (w) => w.length > 2 && !STOPWORDS.has(w),
  );
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

const round = (n: number, d = 1): number => Math.round(n * 10 ** d) / 10 ** d;

export function computeBenchmarks(products: ProductSnapshot[]): CategoryBenchmarks {
  if (!products.length) {
    return {
      sku_count: 0, median_price: 0, p25_price: 0, p75_price: 0,
      avg_discount_pct: 0, avg_image_count: 0, avg_title_chars: 0, avg_word_count: 0,
      top_title_keywords: [], creative_tag_counts: [], category_directives: [],
    };
  }
  const prices = products.map((p) => p.price).sort((a, b) => a - b);
  const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const medianPrice = percentile(prices, 50);
  const p25 = percentile(prices, 25);
  const p75 = percentile(prices, 75);
  const avgImg = avg(products.map((p) => p.image_count));
  const avgTitle = avg(products.map((p) => p.title.length));
  const avgWords = avg(products.map((p) => p.word_count));
  const avgDisc = avg(products.map((p) => p.discount_pct));

  const kw = new Map<string, number>();
  const tags = new Map<string, number>();
  for (const p of products) {
    for (const token of new Set(tokenizeTitle(p.title))) kw.set(token, (kw.get(token) ?? 0) + 1);
    for (const tag of p.creative_tags) tags.set(tag, (tags.get(tag) ?? 0) + 1);
  }
  const topTitleKeywords = [...kw.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([keyword, count]) => ({ keyword, count }));
  const creativeTagCounts = [...tags.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([tag, count]) => ({ tag, count }));
  const topKwNames = topTitleKeywords.slice(0, 4).map((k) => k.keyword).join(", ") || "category terms";

  const category_directives = [
    `Gallery standard: Top tracked listings average ${avgImg.toFixed(1)} images. Aim for at least ${Math.max(5, Math.round(avgImg))} slides mixing studio hero, key ingredients, and usage proof.`,
    `Title pattern: Average length is ${avgTitle.toFixed(0)} characters. Front-load high-frequency tokens (${topKwNames}) before mobile truncation around 60–70 chars.`,
    `Description depth: Leaders average ${avgWords.toFixed(0)} words. Include explicit skin/use-case fit, key actives/specs, and a short 'How to use' block.`,
    `Pricing sweet spot: Middle 50% of listings sit between ${p25.toFixed(0)} and ${p75.toFixed(0)} (median ${medianPrice.toFixed(0)}), with an average visible discount of ${avgDisc.toFixed(1)}%.`,
  ];

  return {
    sku_count: products.length,
    median_price: round(medianPrice, 2),
    p25_price: round(p25, 2),
    p75_price: round(p75, 2),
    avg_discount_pct: round(avgDisc, 1),
    avg_image_count: round(avgImg, 1),
    avg_title_chars: round(avgTitle, 1),
    avg_word_count: round(avgWords, 1),
    top_title_keywords: topTitleKeywords,
    creative_tag_counts: creativeTagCounts,
    category_directives,
  };
}

function inferCreativeTags(p: ProductSnapshot): string[] {
  if (p.creative_tags.length) return p.creative_tags;
  const tags: string[] = [];
  if (p.image_count >= 1) tags.push("studio_hero");
  if (p.image_count >= 3) tags.push("ingredient_callout");
  if (p.image_count >= 5) tags.push("how_to_use");
  if (p.image_count >= 6) tags.push("before_after_or_social_proof");
  if (p.image_count >= 7) tags.push("comparison_chart");
  return tags.length ? tags : ["missing_gallery"];
}

export function computeScoreBreakdown(p: ProductSnapshot, benchmarks: CategoryBenchmarks): ScoreBreakdown {
  const titleLen = p.title.length;
  const descLower = p.description_text.toLowerCase();
  const foundBenefits = BENEFIT_TERMS.filter((t) => descLower.includes(t));
  const imgScore = Math.min(30, Math.floor((p.image_count / Math.max(benchmarks.avg_image_count, 5)) * 25));
  const titleScore = titleLen >= 45 && titleLen <= 90 ? 25 : 15;
  const descScore = Math.min(
    25,
    Math.floor((p.word_count / Math.max(benchmarks.avg_word_count, 80)) * 20) + Math.min(5, foundBenefits.length),
  );
  const stockScore = p.in_stock ? 20 : 5;
  return {
    images: imgScore,
    images_max: 30,
    title: titleScore,
    title_max: 25,
    description: descScore,
    description_max: 25,
    stock: stockScore,
    stock_max: 20,
    benefit_cues: foundBenefits.length,
    title_length: titleLen,
    word_count: p.word_count,
    image_count: p.image_count,
    total: Math.max(10, Math.min(100, imgScore + titleScore + descScore + stockScore)),
  };
}

export function applyRuleBasedDirectives(products: ProductSnapshot[]): ProductSnapshot[] {
  for (const p of products) p.creative_tags = inferCreativeTags(p);
  const benchmarks = computeBenchmarks(products);
  const topKw = benchmarks.top_title_keywords.slice(0, 6).map((k) => k.keyword);

  for (const p of products) {
    const creative =
      p.image_count < Math.max(5, benchmarks.avg_image_count - 0.5)
        ? `Only ${p.image_count} images vs. ${benchmarks.avg_image_count.toFixed(1)} category avg. Add ingredient/spec callout and usage-step infographics.`
        : p.image_count < 7
          ? `Solid gallery (${p.image_count} images). Test adding a side-by-side comparison or texture/scale close-up slide to lift conversion.`
          : `Strong gallery depth (${p.image_count} images). Audit slide 2–3 readability on mobile.`;

    const present = new Set(tokenizeTitle(p.title));
    const missingKw = topKw.filter((k) => !present.has(k));
    const titleLen = p.title.length;
    const title =
      titleLen < 40
        ? `Short title (${titleLen} chars). Add core attribute/size tokens${missingKw.length ? ` such as ${missingKw.slice(0, 3).join(", ")}.` : "."}`
        : titleLen > 95
          ? `Long title (${titleLen} chars) risks mobile truncation. Move key benefit + size into first 65 chars.`
          : missingKw.length
            ? `Good length (${titleLen} chars), but missing common category keywords: ${missingKw.slice(0, 3).join(", ")}.`
            : `Well-structured title (${titleLen} chars) covering top category terms.`;

    const descLower = p.description_text.toLowerCase();
    const foundBenefits = BENEFIT_TERMS.filter((t) => descLower.includes(t));
    const description =
      p.word_count < Math.max(60, benchmarks.avg_word_count * 0.7)
        ? `Thin copy (${p.word_count} words vs. ${benchmarks.avg_word_count.toFixed(0)} avg). Expand with scannable bullets covering benefits, suitability, and usage.`
        : foundBenefits.length < 3
          ? "Copy lacks objection-handling signals (e.g., dermatologist tested, sensitive-skin fit, or 'How to use')."
          : `Comprehensive description (${p.word_count} words) with ${foundBenefits.length} trust/usage cues.`;

    const pctVsMed = benchmarks.median_price > 0 ? ((p.price - benchmarks.median_price) / benchmarks.median_price) * 100 : 0;
    const pricing =
      p.price < benchmarks.p25_price
        ? `Budget tier (${pctVsMed >= 0 ? "+" : ""}${pctVsMed.toFixed(1)}% vs. median). Highlight value-per-ml or bundle upsells to protect margin.`
        : p.price > benchmarks.p75_price
          ? `Premium tier (${pctVsMed >= 0 ? "+" : ""}${pctVsMed.toFixed(1)}% vs. median). Ensure creatives justify price gap via proof/clinical claims.`
          : p.discount_pct === 0 && benchmarks.avg_discount_pct >= 12
            ? `Mid-tier price with no visible discount (category avg ${benchmarks.avg_discount_pct.toFixed(1)}% off). Consider a coupon/bundle offer.`
            : `Positioned near category median (${pctVsMed >= 0 ? "+" : ""}${pctVsMed.toFixed(1)}%) with ${p.discount_pct.toFixed(1)}% visible discount.`;

    p.directives = { creative, title, description, pricing };
    p.score_breakdown = computeScoreBreakdown(p, benchmarks);
    p.score = p.score_breakdown.total;
  }
  return products;
}
