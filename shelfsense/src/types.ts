export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

export interface ListingDirectives {
  creative: string;
  title: string;
  description: string;
  pricing: string;
}

export interface ScoreBreakdown {
  images: number;
  images_max: number;
  title: number;
  title_max: number;
  description: number;
  description_max: number;
  stock: number;
  stock_max: number;
  benefit_cues: number;
  title_length: number;
  word_count: number;
  image_count: number;
  total: number;
}

export interface ProductSnapshot {
  sku_id: string;
  source_store: string;
  source_url: string;
  captured_at: string;
  rank: number;
  title: string;
  vendor: string;
  product_type: string;
  price: number;
  mrp: number | null;
  discount_pct: number;
  currency: string;
  in_stock: boolean;
  rating: number | null;
  review_count: number | null;
  extraction_method: string;
  description_text: string;
  word_count: number;
  image_count: number;
  image_urls: string[];
  tags: string[];
  creative_tags: string[];
  is_yours: boolean;
  score: number;
  score_breakdown?: ScoreBreakdown;
  directives: ListingDirectives;
}

export interface CategoryBenchmarks {
  sku_count: number;
  median_price: number;
  p25_price: number;
  p75_price: number;
  avg_discount_pct: number;
  avg_image_count: number;
  avg_title_chars: number;
  avg_word_count: number;
  top_title_keywords: Array<{ keyword: string; count: number }>;
  creative_tag_counts: Array<{ tag: string; count: number }>;
  category_directives: string[];
}

export interface ChangeEvent {
  sku_id: string;
  title: string;
  change_type: string;
  old_value?: string;
  new_value?: string;
  delta_pct?: number;
}

export interface UserProfile {
  id: string;
  product_name: string;
  product_url: string;
  keywords: string[];
  currency: string;
  sources: string[];
  created_at: string;
  updated_at: string;
}

export interface PersonalizedInsight {
  match_confidence: "exact" | "partial" | "none";
  your_product: ProductSnapshot | null;
  rank: number | null;
  total_competitors: number;
  price_vs_median_pct: number;
  score_gap: number;
  missing_keywords: string[];
  priority_actions: string[];
}

export interface DashboardPayload {
  id: string;
  category_name: string;
  generated_at: string;
  analysis_mode: string;
  benchmarks: CategoryBenchmarks;
  changes: ChangeEvent[];
  products: ProductSnapshot[];
  profile: UserProfile;
  personalized: PersonalizedInsight;
  history: HistoryRow[];
}

export interface HistoryRow {
  run_date: string;
  sku_count: number;
  median_price: number;
  p25_price: number;
  p75_price: number;
  avg_discount_pct: number;
  avg_image_count: number;
  changes_count: number;
}

export interface DiscoveredListing {
  url: string;
  store: string;
  title_hint: string;
  currency: string;
  provider: string;
}
