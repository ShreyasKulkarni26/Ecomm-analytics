from __future__ import annotations

from src.models import ChangeEvent, ProductSnapshot


def compute_diff(
    previous: list[ProductSnapshot],
    current: list[ProductSnapshot],
) -> list[ChangeEvent]:
    """Compare previous run snapshots against current run to surface changes."""
    if not previous:
        return []

    prev_map = {p.sku_id: p for p in previous}
    curr_map = {p.sku_id: p for p in current}
    events: list[ChangeEvent] = []

    for sku_id, curr in curr_map.items():
        if sku_id not in prev_map:
            events.append(
                ChangeEvent(
                    sku_id=sku_id,
                    title=curr.title,
                    change_type="new_sku",
                    new_value=f"{curr.price:.0f} {curr.currency}",
                )
            )
            continue

        prev = prev_map[sku_id]

        # Price delta (>= 1%)
        if prev.price > 0:
            delta_pct = ((curr.price - prev.price) / prev.price) * 100
            if abs(delta_pct) >= 1.0:
                events.append(
                    ChangeEvent(
                        sku_id=sku_id,
                        title=curr.title,
                        change_type="price_drop" if delta_pct < 0 else "price_increase",
                        old_value=f"{prev.price:.0f}",
                        new_value=f"{curr.price:.0f}",
                        delta_pct=round(delta_pct, 1),
                    )
                )

        # Stock status
        if prev.in_stock and not curr.in_stock:
            events.append(
                ChangeEvent(
                    sku_id=sku_id,
                    title=curr.title,
                    change_type="stock_out",
                    old_value="In Stock",
                    new_value="Out of Stock",
                )
            )
        elif not prev.in_stock and curr.in_stock:
            events.append(
                ChangeEvent(
                    sku_id=sku_id,
                    title=curr.title,
                    change_type="back_in_stock",
                    old_value="Out of Stock",
                    new_value="In Stock",
                )
            )

        # Title edit
        if prev.title.strip() != curr.title.strip():
            events.append(
                ChangeEvent(
                    sku_id=sku_id,
                    title=curr.title,
                    change_type="title_edit",
                    old_value=prev.title[:80],
                    new_value=curr.title[:80],
                )
            )

        # Image count change
        if prev.image_count != curr.image_count:
            events.append(
                ChangeEvent(
                    sku_id=sku_id,
                    title=curr.title,
                    change_type="image_change",
                    old_value=str(prev.image_count),
                    new_value=str(curr.image_count),
                )
            )

    for sku_id, prev in prev_map.items():
        if sku_id not in curr_map:
            events.append(
                ChangeEvent(
                    sku_id=sku_id,
                    title=prev.title,
                    change_type="removed_sku",
                    old_value=f"{prev.price:.0f} {prev.currency}",
                )
            )

    return events
