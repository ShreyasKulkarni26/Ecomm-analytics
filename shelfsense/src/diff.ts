import type { ChangeEvent, ProductSnapshot } from "./types";

export function computeDiff(previous: ProductSnapshot[], current: ProductSnapshot[]): ChangeEvent[] {
  if (!previous.length) return [];
  const prevMap = new Map(previous.map((p) => [p.sku_id, p]));
  const currMap = new Map(current.map((p) => [p.sku_id, p]));
  const events: ChangeEvent[] = [];

  for (const [sku, curr] of currMap) {
    const prev = prevMap.get(sku);
    if (!prev) {
      events.push({
        sku_id: sku,
        title: curr.title,
        change_type: "new_sku",
        new_value: `${Math.round(curr.price)} ${curr.currency}`,
      });
      continue;
    }
    if (prev.price > 0) {
      const delta = ((curr.price - prev.price) / prev.price) * 100;
      if (Math.abs(delta) >= 1) {
        events.push({
          sku_id: sku,
          title: curr.title,
          change_type: delta < 0 ? "price_drop" : "price_increase",
          old_value: String(Math.round(prev.price)),
          new_value: String(Math.round(curr.price)),
          delta_pct: Math.round(delta * 10) / 10,
        });
      }
    }
    if (prev.in_stock && !curr.in_stock) {
      events.push({ sku_id: sku, title: curr.title, change_type: "stock_out", old_value: "In Stock", new_value: "Out of Stock" });
    } else if (!prev.in_stock && curr.in_stock) {
      events.push({ sku_id: sku, title: curr.title, change_type: "back_in_stock", old_value: "Out of Stock", new_value: "In Stock" });
    }
    if (prev.title.trim() !== curr.title.trim()) {
      events.push({ sku_id: sku, title: curr.title, change_type: "title_edit", old_value: prev.title.slice(0, 80), new_value: curr.title.slice(0, 80) });
    }
    if (prev.image_count !== curr.image_count) {
      events.push({ sku_id: sku, title: curr.title, change_type: "image_change", old_value: String(prev.image_count), new_value: String(curr.image_count) });
    }
  }
  for (const [sku, prev] of prevMap) {
    if (!currMap.has(sku)) {
      events.push({
        sku_id: sku,
        title: prev.title,
        change_type: "removed_sku",
        old_value: `${Math.round(prev.price)} ${prev.currency}`,
      });
    }
  }
  return events;
}
