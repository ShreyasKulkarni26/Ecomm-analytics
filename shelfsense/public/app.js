(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const money = (n, cur) => `${cur || "INR"} ${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  const BENEFIT_TERMS = [
    "sensitive", "clinically", "dermatologist", "tested", "fragrance-free",
    "paraben-free", "vegan", "cruelty-free", "non-comedogenic", "how to use",
    "ingredients", "results", "spf", "glow", "brighten", "dark spots",
  ];
  const link = (url, text) =>
    /^https?:\/\//i.test(url || "")
      ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="source-link">${esc(text)} <span class="ext" aria-hidden="true">↗</span></a>`
      : esc(text);
  let current = null;

  function status(el, message, isError) {
    el.textContent = message;
    el.classList.remove("hidden");
    el.classList.toggle("error", Boolean(isError));
  }
  function clearStatus(el) {
    el.classList.add("hidden");
    el.textContent = "";
  }

  function showView(which) {
    $("onboardView").classList.toggle("hidden", which !== "onboard");
    $("dashboardView").classList.toggle("hidden", which !== "dashboard");
    $("methodView").classList.toggle("hidden", which !== "method");
  }
  $("methodBtn").addEventListener("click", () => showView("method"));
  $("footerMethodBtn").addEventListener("click", () => showView("method"));
  $("backToDashBtn").addEventListener("click", () => showView(current ? "dashboard" : "onboard"));

  async function api(path, options) {
    const res = await fetch(path, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // --- Onboarding ---
  $("newProductBtn").addEventListener("click", () => {
    showView("onboard");
    $("productName").focus();
  });

  $("onboardForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const product_name = $("productName").value.trim();
    const product_url = $("productUrl").value.trim();
    const currency = $("currency").value;
    const btn = $("onboardSubmit");
    const st = $("onboardStatus");
    if (!product_name) return;
    btn.disabled = true;
    status(st, "Searching public storefronts for comparable listings…");
    try {
      const timer = setInterval(() => {
        if (!st.classList.contains("hidden")) {
          const msg = st.textContent;
          if (msg.includes("Searching")) status(st, "Extracting live prices, photos and descriptions…");
          else if (msg.includes("Extracting")) status(st, "Scoring listings and building your personalised dashboard…");
        }
      }, 4500);
      const payload = await api("/api/onboard", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ product_name, product_url, currency }),
      });
      clearInterval(timer);
      clearStatus(st);
      btn.disabled = false;
      current = payload;
      render(payload);
      showView("dashboard");
      loadProfiles(payload.id);
    } catch (err) {
      btn.disabled = false;
      status(st, err.message || "Something went wrong. Please try again.", true);
    }
  });

  // --- Refresh actions ---
  async function refresh(rediscover) {
    if (!current) return;
    const st = $("dashStatus");
    $("refreshBtn").disabled = true;
    $("rediscoverBtn").disabled = true;
    status(st, rediscover ? "Discovering new competitors and re-scraping listings…" : "Refreshing live listings…");
    try {
      const payload = await api("/api/refresh", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: current.id, rediscover }),
      });
      current = payload;
      render(payload);
      clearStatus(st);
    } catch (err) {
      status(st, err.message || "Refresh failed.", true);
    } finally {
      $("refreshBtn").disabled = false;
      $("rediscoverBtn").disabled = false;
    }
  }
  $("refreshBtn").addEventListener("click", () => refresh(false));
  $("rediscoverBtn").addEventListener("click", () => refresh(true));

  $("profileSwitcher").addEventListener("change", async (e) => {
    const id = e.target.value;
    if (!id) return;
    const st = $("dashStatus");
    status(st, "Loading dashboard…");
    try {
      const payload = await api(`/api/dashboard?id=${encodeURIComponent(id)}`);
      current = payload;
      render(payload);
      clearStatus(st);
    } catch (err) {
      status(st, err.message, true);
    }
  });

  // --- Tabs ---
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
      btn.classList.add("active");
      $("tab-" + btn.dataset.tab).classList.remove("hidden");
    });
  });

  // --- SVG charts ---
  function hBarChart(rows, opts) {
    if (!rows.length) return '<p class="empty">No data to chart yet.</p>';
    const width = 460, labelW = opts.labelW || 150, right = 56, rowH = 28, top = 18;
    const max = opts.max || Math.max(...rows.map((r) => r.value), 1);
    const height = top + rows.length * rowH + 12;
    let s = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(opts.title || "Bar chart")}">`;
    rows.forEach((r, i) => {
      const y = top + i * rowH;
      const w = Math.max(2, (r.value / max) * (width - labelW - right));
      const label = esc(String(r.label).slice(0, 24));
      s += `<text class="axis-label" x="${labelW - 8}" y="${y + 15}" text-anchor="end">${label}</text>`;
      s += `<rect class="bar-rect ${r.cls || ""}" x="${labelW}" y="${y + 3}" width="${w.toFixed(1)}" height="16" rx="3"/>`;
      s += `<text class="axis-label" x="${(labelW + w + 6).toFixed(1)}" y="${y + 15}">${esc(opts.format ? opts.format(r.value) : r.value)}</text>`;
    });
    return s + "</svg>";
  }

  function scatterChart(products) {
    if (!products.length) return '<p class="empty">No data.</p>';
    const width = 460, height = 230, pad = 36;
    const maxX = Math.max(...products.map((p) => p.title.length), 100);
    const maxY = Math.max(...products.map((p) => p.word_count), 80);
    let s = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Title length vs description depth">`;
    s += `<line class="grid-line" x1="${pad}" y1="${height - pad}" x2="${width - 12}" y2="${height - pad}"/>`;
    s += `<line class="grid-line" x1="${pad}" y1="12" x2="${pad}" y2="${height - pad}"/>`;
    s += `<text class="axis-label" x="${pad + 4}" y="${height - 10}">TITLE CHARS →</text>`;
    s += `<text class="axis-label" x="4" y="22">WORDS</text>`;
    products.forEach((p) => {
      const x = pad + (p.title.length / maxX) * (width - pad - 20);
      const y = height - pad - (p.word_count / maxY) * (height - pad - 24);
      const r = Math.max(4, Math.min(10, p.image_count));
      s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${p.is_yours ? "#d96b43" : "#2a7b76"}" fill-opacity=".75" stroke="#fff" stroke-width="1.5"><title>${esc(p.title)} — ${p.title.length} chars, ${p.word_count} words</title></circle>`;
    });
    return s + "</svg>";
  }

  function lineChart(history, currency) {
    if (!history || history.length < 2) return '<p class="empty">Price history builds after 2 or more snapshots.</p>';
    const width = 900, height = 240, pad = 42;
    const vals = history.flatMap((h) => [h.p25_price, h.median_price, h.p75_price]);
    const min = Math.min(...vals) * 0.9, max = Math.max(...vals) * 1.05;
    const x = (i) => pad + (i / (history.length - 1)) * (width - pad - 24);
    const y = (v) => height - pad - ((v - min) / Math.max(1, max - min)) * (height - pad - 20);
    const series = [
      { key: "p25_price", color: "#e09f3e", label: "P25" },
      { key: "median_price", color: "#2a7b76", label: "Median" },
      { key: "p75_price", color: "#d96b43", label: "P75" },
    ];
    let s = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Price band trend">`;
    for (let i = 0; i < 4; i++) {
      const yy = pad + (i / 3) * (height - pad - 20);
      s += `<line class="grid-line" x1="${pad}" y1="${yy}" x2="${width - 12}" y2="${yy}"/>`;
    }
    series.forEach((ser) => {
      const pts = history.map((h, i) => `${x(i).toFixed(1)},${y(h[ser.key]).toFixed(1)}`).join(" ");
      s += `<polyline fill="none" stroke="${ser.color}" stroke-width="2.5" points="${pts}"/>`;
      history.forEach((h, i) => {
        s += `<circle cx="${x(i).toFixed(1)}" cy="${y(h[ser.key]).toFixed(1)}" r="3.5" fill="${ser.color}"><title>${ser.label} ${money(h[ser.key], currency)} on ${h.run_date}</title></circle>`;
      });
    });
    history.forEach((h, i) => {
      if (history.length <= 12 || i % Math.ceil(history.length / 10) === 0 || i === history.length - 1) {
        s += `<text class="axis-label" x="${x(i).toFixed(1)}" y="${height - 14}" text-anchor="middle">${esc(h.run_date.slice(5))}</text>`;
      }
    });
    return s + "</svg>";
  }

  function table(headers, rows) {
    if (!rows.length) return '<p class="empty">No rows.</p>';
    return `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
  }

  function getBreakdown(p, b) {
    if (p.score_breakdown) return p.score_breakdown;
    const descLower = String(p.description_text || "").toLowerCase();
    const cues = BENEFIT_TERMS.filter((t) => descLower.includes(t)).length;
    const titleLen = p.title.length;
    const images = Math.min(30, Math.floor((p.image_count / Math.max(b.avg_image_count, 5)) * 25));
    const title = titleLen >= 45 && titleLen <= 90 ? 25 : 15;
    const desc = Math.min(25, Math.floor((p.word_count / Math.max(b.avg_word_count, 80)) * 20) + Math.min(5, cues));
    const stock = p.in_stock ? 20 : 5;
    return {
      images, images_max: 30, title, title_max: 25,
      description: desc, description_max: 25, stock, stock_max: 20,
      benefit_cues: cues, title_length: titleLen, word_count: p.word_count,
      image_count: p.image_count, total: Math.max(10, Math.min(100, images + title + desc + stock)),
    };
  }

  function breakdownHtml(p, b) {
    const k = getBreakdown(p, b);
    const rows = [
      ["Gallery depth", `${k.images} / ${k.images_max}`, `min(30, floor((${k.image_count} / max(${b.avg_image_count}, 5)) × 25))`, "images vs category avg"],
      ["Title structure", `${k.title} / ${k.title_max}`, `${k.title_length} chars → ${k.title === 25 ? "25 (45–90 chars)" : "15 (outside 45–90)"}`, "length band"],
      ["Description & trust cues", `${k.description} / ${k.description_max}`, `min(25, floor((${k.word_count} / max(${b.avg_word_count}, 80)) × 20) + min(5, ${k.benefit_cues}))`, "words + 16-term cue list"],
      ["Stock availability", `${k.stock} / ${k.stock_max}`, p.in_stock ? "20 (in stock)" : "5 (out of stock)", "stock flag"],
    ];
    return `<div class="table-scroll"><table><thead><tr><th>Component</th><th>Points</th><th>Substituted values</th><th>Input</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td><strong>${esc(r[0])}</strong></td><td><strong>${esc(r[1])}</strong></td><td><code>${esc(r[2])}</code></td><td>${esc(r[3])}</td></tr>`).join("")}
      <tr class="yours"><td><strong>TOTAL</strong></td><td><strong>${k.total} / 100</strong></td><td><code>max(10, min(100, sum))</code></td><td>Rule-based completeness estimate</td></tr>
    </tbody></table></div>
    <p class="provenance-intro">Source page: ${link(p.source_url, p.source_url)} · Extraction: <code>${esc(p.extraction_method)}</code> · Captured ${esc(p.captured_at)}. This is a deterministic heuristic, not a sales or search-ranking prediction. <button type="button" class="link-btn" id="inlineMethodBtn">See full methodology →</button></p>`;
  }

  // --- Render dashboard ---
  function render(d) {
    const cur = d.profile?.currency || d.products?.[0]?.currency || "INR";
    const b = d.benchmarks;
    const p = d.personalized;
    const yours = p?.your_product;
    const products = d.products || [];

    $("dashTitle").textContent = d.profile?.product_name || d.category_name;
    $("dashSub").textContent = `${products.length} live listings · last updated ${d.generated_at.slice(0, 10)} · auto-refreshed every 3 days`;
    $("modeTag").textContent = "PERSONALISED MARKET DASHBOARD";

    const conf = p?.match_confidence;
    $("matchBadge").textContent =
      conf === "exact" ? "MATCHED YOUR LISTING" : conf === "partial" ? "CLOSEST MATCH" : "LISTING NOT MATCHED";

    $("yourKpis").innerHTML = [
      ["YOUR LISTING SCORE", yours ? `${yours.score} / 100` : "—", "out of 100"],
      ["MARKET RANK", p?.rank ? `#${p.rank} of ${products.length}` : "—", "by listing score"],
      ["YOUR PRICE", yours ? money(yours.price, cur) : "—", `${p?.price_vs_median_pct >= 0 ? "+" : ""}${Number(p?.price_vs_median_pct || 0).toFixed(1)}% vs median`],
      ["GALLERY DEPTH", yours ? `${yours.image_count} images` : "—", `avg ${b.avg_image_count.toFixed(1)} images`],
    ].map(([label, val, sub]) => `<div class="kpi"><span class="mono">${esc(label)}</span><strong>${esc(val)}</strong><small>${esc(sub)}</small></div>`).join("");

    $("yourCaption").innerHTML = yours
      ? `${esc(p.match_confidence === "partial" ? "Closest matching listing" : "Matched your listing")}: <strong>${esc(yours.title.slice(0, 120))}</strong> · ${p.score_gap} pts behind the top listing · ${p.total_competitors} competitors tracked`
      : "We could not confirm your exact listing among the discovered results. Paste your product URL when onboarding for an exact side-by-side comparison.";

    $("priorityList").innerHTML = (p?.priority_actions || []).map((a) => `<li>${esc(a)}</li>`).join("");
    $("scoreBreakdown").innerHTML = yours
      ? breakdownHtml(yours, b)
      : '<p class="empty">Once your listing is matched, the exact point-by-point score breakdown appears here. Paste your product URL when onboarding for an exact match.</p>';
    const inlineBtn = $("inlineMethodBtn");
    if (inlineBtn) inlineBtn.addEventListener("click", () => showView("method"));

    $("marketKpis").innerHTML = [
      ["TRACKED LISTINGS", b.sku_count, `${new Set(products.map((x) => x.source_store)).size} storefronts`],
      ["MEDIAN PRICE", money(b.median_price, cur), `P25 ${money(b.p25_price, cur)} · P75 ${money(b.p75_price, cur)}`],
      ["AVG DISCOUNT", `${b.avg_discount_pct.toFixed(1)}%`, "visible markdown"],
      ["AVG IMAGES / SKU", b.avg_image_count.toFixed(1), `avg ${b.avg_word_count.toFixed(0)} description words`],
    ].map(([label, val, sub]) => `<div class="kpi"><span class="mono">${esc(label)}</span><strong>${esc(val)}</strong><small>${esc(sub)}</small></div>`).join("");

    // Overview
    const bySku = new Map(products.map((x) => [x.sku_id, x]));
    $("categoryDirectives").innerHTML = (b.category_directives || []).map((x) => `<li>${esc(x)}</li>`).join("");
    $("changesBox").innerHTML = (d.changes || []).length
      ? table(["Type", "Product", "From", "To"], d.changes.slice(0, 25).map((c) => {
          const cls = c.change_type === "price_drop" ? "drop" : c.change_type === "price_increase" ? "rise" : "";
          const src = bySku.get(c.sku_id);
          return `<tr><td><span class="badge ${cls}">${esc(c.change_type.replace("_", " "))}</span></td><td>${src ? link(src.source_url, String(c.title).slice(0, 70)) : esc(String(c.title).slice(0, 70))}</td><td>${esc(c.old_value ?? "—")}</td><td>${esc(c.new_value ?? "—")}</td></tr>`;
        }))
      : '<p class="empty">No changes detected yet (or this is the first snapshot).</p>';

    const byStore = [...products].sort((a, b2) => a.score - b2.score).slice(-10).map((x) => ({
      label: x.source_store, value: x.score, cls: x.is_yours ? "yours" : "",
    }));
    $("scoreChart").innerHTML = hBarChart(byStore, { title: "Listing quality score", max: 100 });
    const priceRows = [...products].sort((a, b2) => a.price - b2.price).slice(-10).map((x) => ({
      label: x.title.slice(0, 32), value: Math.round(x.price), cls: x.is_yours ? "yours" : "",
    }));
    $("priceChart").innerHTML = hBarChart(priceRows, { title: "Price distribution", labelW: 175, format: (v) => money(v, cur) });

    $("sourceCount").textContent = `${products.length} VERIFIABLE URLS`;
    $("provenanceTable").innerHTML = table(
      ["#", "Store", "Actual listing page we scraped", "Price", "Score (img+title+desc+stock)", "Extraction", "Captured"],
      products.map((x) => {
        const k = getBreakdown(x, b);
        let host = "source";
        try { host = new URL(x.source_url).hostname.replace(/^www\./, ""); } catch { /* keep */ }
        return `<tr class="${x.is_yours ? "yours" : ""}"><td>${x.rank}</td><td>${esc(x.source_store)}</td><td>${link(x.source_url, x.title.slice(0, 82))}<div class="url-line">${esc(host)}${x.is_yours ? " · YOUR LISTING" : ""}</div></td><td>${esc(money(x.price, x.currency))}</td><td><strong>${x.score}</strong> <span class="score-parts" title="Gallery ${k.images}/30 + Title ${k.title}/25 + Description ${k.description}/25 + Stock ${k.stock}/20">(${k.images}+${k.title}+${k.description}+${k.stock})</span></td><td><code>${esc(x.extraction_method)}</code></td><td>${esc(x.captured_at)}</td></tr>`;
      }),
    );

    // Creatives
    $("tagChart").innerHTML = hBarChart(
      (b.creative_tag_counts || []).map((x) => ({ label: x.tag.replace(/_/g, " "), value: x.count })),
      { title: "Creative pattern coverage", labelW: 175 },
    );
    $("imageChart").innerHTML = hBarChart(
      [...products].sort((a, b2) => b2.image_count - a.image_count).slice(0, 10).map((x) => ({
        label: x.source_store, value: x.image_count, cls: x.is_yours ? "yours" : "",
      })),
      { title: "Gallery image count", format: (v) => `${v} imgs` },
    );
    $("creativeTable").innerHTML = table(
      ["#", "Store", "Title", "Images", "Creative directive"],
      products.map((x) => `<tr class="${x.is_yours ? "yours" : ""}"><td>${x.rank}</td><td>${esc(x.source_store)}</td><td>${link(x.source_url, x.title.slice(0, 60))}</td><td>${x.image_count}</td><td>${esc(x.directives?.creative || "")}</td></tr>`),
    );

    // Copy
    $("keywordChart").innerHTML = hBarChart(
      (b.top_title_keywords || []).slice(0, 10).map((x) => ({ label: x.keyword, value: x.count })),
      { title: "Top recurring title keywords", labelW: 120 },
    );
    $("scatterChart").innerHTML = scatterChart(products);
    $("copyTable").innerHTML = table(
      ["#", "Store", "Title", "Title directive", "Description directive"],
      products.map((x) => `<tr class="${x.is_yours ? "yours" : ""}"><td>${x.rank}</td><td>${esc(x.source_store)}</td><td>${link(x.source_url, x.title.slice(0, 55))}</td><td>${esc(x.directives?.title || "")}</td><td>${esc(x.directives?.description || "")}</td></tr>`),
    );

    // Pricing
    $("trendChart").innerHTML = lineChart(d.history, cur);
    const exportCols = ["rank", "source_store", "title", "price", "mrp", "discount_pct", "in_stock", "score", "pricing_directive", "source_url"];
    $("pricingTable").innerHTML = table(
      ["#", "Store", "Title", "Price", "MRP", "Disc %", "Stock", "Score"],
      products.map((x) => `<tr class="${x.is_yours ? "yours" : ""}"><td>${x.rank}</td><td>${esc(x.source_store)}</td><td>${link(x.source_url, x.title.slice(0, 62))}</td><td>${esc(money(x.price, x.currency))}</td><td>${x.mrp ? esc(money(x.mrp, x.currency)) : "—"}</td><td>${x.discount_pct.toFixed(1)}</td><td>${x.in_stock ? "In stock" : "Out"}</td><td>${x.score}</td></tr>`),
    );
    $("exportBtn").onclick = () => {
      const csv = [exportCols.join(","), ...products.map((x) =>
        exportCols.map((k) => `"${String(x[k] ?? "").replace(/"/g, '""')}"`).join(","),
      )].join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = "shelfsense_insights.csv";
      a.click();
      URL.revokeObjectURL(a.href);
    };
  }

  async function loadProfiles(selectedId) {
    try {
      const data = await api("/api/profiles");
      const sel = $("profileSwitcher");
      sel.innerHTML = (data.profiles || [])
        .map((p) => `<option value="${esc(p.id)}" ${p.id === selectedId ? "selected" : ""}>${esc(p.product_name.slice(0, 38))}</option>`)
        .join("");
    } catch { /* non-critical */ }
  }

  async function init() {
    const st = $("dashStatus");
    try {
      const payload = await api("/api/dashboard");
      current = payload;
      render(payload);
      showView("dashboard");
      loadProfiles(payload.id);
    } catch {
      showView("onboard");
    }
  }
  init();
})();
