from __future__ import annotations

import json
from pathlib import Path

import pandas as pd
import plotly.express as px
import streamlit as st

ROOT = Path(__file__).resolve().parent
LATEST_PATH = ROOT / "data" / "latest.json"
HISTORY_PATH = ROOT / "data" / "history.json"

st.set_page_config(
    page_title="E-Commerce Category Intelligence",
    page_icon="📊",
    layout="wide",
)


@st.cache_data(ttl=300)
def load_dashboard_data() -> tuple[dict | None, list[dict]]:
    latest = json.loads(LATEST_PATH.read_text(encoding="utf-8")) if LATEST_PATH.exists() else None
    history = json.loads(HISTORY_PATH.read_text(encoding="utf-8")) if HISTORY_PATH.exists() else []
    return latest, history


latest, history = load_dashboard_data()

if not latest or not latest.get("products"):
    st.title("E-Commerce Category Intelligence")
    st.warning(
        "No snapshot data found yet. Run `python -m src.pipeline --demo` (for sample data) "
        "or configure `config/categories.yaml` and run `python -m src.pipeline`."
    )
    st.stop()

bench = latest["benchmarks"]
products = latest["products"]
changes = latest.get("changes", [])
df = pd.DataFrame(products)
currency = df["currency"].iloc[0] if "currency" in df.columns and len(df) else "INR"

# Extract directive columns cleanly for table views
df["creative_directive"] = df["directives"].apply(lambda d: d.get("creative", ""))
df["title_directive"] = df["directives"].apply(lambda d: d.get("title", ""))
df["description_directive"] = df["directives"].apply(lambda d: d.get("description", ""))
df["pricing_directive"] = df["directives"].apply(lambda d: d.get("pricing", ""))
df["title_chars"] = df["title"].str.len()

# Sidebar filters
with st.sidebar:
    st.header("Filters")
    stores = sorted(df["source_store"].unique().tolist())
    selected_stores = st.multiselect("Storefronts", stores, default=stores)
    in_stock_only = st.checkbox("In-stock SKUs only", value=False)
    min_score = st.slider("Minimum listing score", 0, 100, 0, step=5)
    st.divider()
    st.caption(f"Last updated: {latest['generated_at'][:10]}")
    st.caption(f"Analysis mode: `{latest.get('analysis_mode', 'rules_only')}`")

filtered = df[df["source_store"].isin(selected_stores) & (df["score"] >= min_score)].copy()
if in_stock_only:
    filtered = filtered[filtered["in_stock"]]

st.title(f"📊 {latest['category_name']}")
if latest.get("analysis_mode") == "demo_seed":
    st.info(
        "Viewing **demo seed data**. Update `config/categories.yaml` with real Shopify D2C domains "
        "and run GitHub Actions to track live listings."
    )

# Top KPI strip
c1, c2, c3, c4 = st.columns(4)
c1.metric("Tracked SKUs", f"{len(filtered)} / {bench['sku_count']}")
c2.metric("Median Price", f"{currency} {bench['median_price']:,.0f}")
c3.metric("Avg Discount", f"{bench['avg_discount_pct']:.1f}%")
c4.metric("Avg Images / SKU", f"{bench['avg_image_count']:.1f}")

tab_overview, tab_creatives, tab_copy, tab_pricing = st.tabs(
    ["Overview & Changes", "Creatives", "Titles & Descriptions", "Pricing & History"]
)

with tab_overview:
    st.subheader("Category Directives")
    for directive in bench.get("category_directives", []):
        st.markdown(f"- {directive}")

    st.subheader("What Changed Since Last Run")
    if changes:
        st.dataframe(pd.DataFrame(changes), use_container_width=True, hide_index=True)
    else:
        st.caption("No changes detected yet (or this is the first snapshot).")

    col_a, col_b = st.columns(2)
    with col_a:
        fig_score = px.bar(
            filtered.sort_values("score", ascending=True),
            x="score",
            y="source_store",
            color="in_stock",
            orientation="h",
            title="Listing Quality Score by Store",
            hover_data=["title", "price", "image_count"],
        )
        st.plotly_chart(fig_score, use_container_width=True)
    with col_b:
        fig_hist = px.histogram(
            filtered,
            x="price",
            nbins=10,
            title=f"Price Distribution ({currency})",
            labels={"price": f"Price ({currency})"},
        )
        st.plotly_chart(fig_hist, use_container_width=True)

with tab_creatives:
    st.subheader("Creative Gallery Benchmarks")
    col_c1, col_c2 = st.columns(2)
    with col_c1:
        tag_data = bench.get("creative_tag_counts", [])
        if tag_data:
            tag_df = pd.DataFrame(tag_data)
            fig_tags = px.bar(
                tag_df,
                x="count",
                y="tag",
                orientation="h",
                title="Creative Pattern Coverage Across Category",
            )
            st.plotly_chart(fig_tags, use_container_width=True)
    with col_c2:
        fig_imgs = px.bar(
            filtered.sort_values("image_count", ascending=False),
            x="source_store",
            y="image_count",
            color="score",
            title="Gallery Image Count per Listing",
            hover_data=["title"],
        )
        fig_imgs.add_hline(
            y=bench["avg_image_count"],
            line_dash="dash",
            annotation_text=f"Avg: {bench['avg_image_count']:.1f}",
        )
        st.plotly_chart(fig_imgs, use_container_width=True)

    st.subheader("Per-SKU Creative Directives")
    st.dataframe(
        filtered[["rank", "source_store", "title", "image_count", "creative_directive"]],
        use_container_width=True,
        hide_index=True,
    )

with tab_copy:
    st.subheader("Title Keyword Frequency & Length")
    col_t1, col_t2 = st.columns(2)
    with col_t1:
        kw_data = bench.get("top_title_keywords", [])
        if kw_data:
            kw_df = pd.DataFrame(kw_data).sort_values("count", ascending=True)
            fig_kw = px.bar(
                kw_df,
                x="count",
                y="keyword",
                orientation="h",
                title="Top Recurring Title Keywords",
            )
            st.plotly_chart(fig_kw, use_container_width=True)
    with col_t2:
        fig_scatter = px.scatter(
            filtered,
            x="title_chars",
            y="word_count",
            size="image_count",
            color="score",
            hover_data=["source_store", "title"],
            title="Title Length vs. Description Depth",
            labels={"title_chars": "Title Characters", "word_count": "Description Words"},
        )
        st.plotly_chart(fig_scatter, use_container_width=True)

    st.subheader("Title & Description Directives")
    st.dataframe(
        filtered[["rank", "source_store", "title", "title_directive", "description_directive"]],
        use_container_width=True,
        hide_index=True,
    )

with tab_pricing:
    st.subheader("Pricing Trends Over Time")
    if history:
        hdf = pd.DataFrame(history)
        fig_trend = px.line(
            hdf,
            x="run_date",
            y=["p25_price", "median_price", "p75_price"],
            markers=True,
            title=f"Category Price Band Trend ({currency})",
            labels={"value": f"Price ({currency})", "run_date": "Run Date"},
        )
        st.plotly_chart(fig_trend, use_container_width=True)
    else:
        st.caption("History chart populates after multiple scheduled runs.")

    st.subheader("Per-SKU Pricing & Export")
    export_cols = [
        "rank", "source_store", "title", "price", "mrp", "discount_pct",
        "in_stock", "score", "pricing_directive", "source_url",
    ]
    st.dataframe(filtered[export_cols], use_container_width=True, hide_index=True)

    csv_bytes = filtered[export_cols].to_csv(index=False).encode("utf-8")
    st.download_button(
        label="Download filtered insights as CSV",
        data=csv_bytes,
        file_name="category_insights.csv",
        mime="text/csv",
    )
