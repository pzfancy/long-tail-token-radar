// Long Tail Radar — client logic.
// Data: CoinGecko /coins/markets (public endpoint by default; optional user key).
// All scoring happens locally; see Methodology section in index.html.
(function () {
  "use strict";
  var CFG = window.LTR_CONFIG || { API_BASE: "https://api.coingecko.com/api/v3", PAGES: [2, 3], PER_PAGE: 250, COINGECKO_API_KEY: "" };
  var state = {
    view: "longtail",
    longtail: [],
    solana: [],
    solanaIds: {},
    loadedAt: null,
    demo: false,
    detailCache: {},
    watchlist: loadWatchlist(),
    watchOnly: false,
  };

  // ---------- watchlist (browser-local only) ----------
  function loadWatchlist() {
    try {
      var raw = JSON.parse(localStorage.getItem("ltr_watchlist") || "[]");
      var set = {};
      if (Array.isArray(raw)) raw.forEach(function (id) { set[id] = true; });
      return set;
    } catch (e) { return {}; }
  }
  function saveWatchlist() {
    try { localStorage.setItem("ltr_watchlist", JSON.stringify(Object.keys(state.watchlist))); } catch (e) {}
  }
  function isWatched(id) { return !!state.watchlist[id]; }
  function toggleWatch(id) {
    if (state.watchlist[id]) delete state.watchlist[id]; else state.watchlist[id] = true;
    saveWatchlist();
    updateWatchButton();
  }
  function watchCount() { return Object.keys(state.watchlist).length; }
  function updateWatchButton() {
    var b = $("watchOnlyBtn");
    if (!b) return;
    b.textContent = (state.watchOnly ? "★" : "☆") + " Watchlist only (" + watchCount() + ")";
    b.classList.toggle("active", state.watchOnly);
    b.setAttribute("aria-pressed", state.watchOnly ? "true" : "false");
  }
  var $ = function (id) { return document.getElementById(id); };

  // ---------- formatting ----------
  function fmtUSD(v, digits) {
    if (v === null || v === undefined || isNaN(v)) return "—";
    var d = digits === undefined ? 2 : digits;
    if (Math.abs(v) >= 1e9) return "$" + (v / 1e9).toFixed(2) + "B";
    if (Math.abs(v) >= 1e6) return "$" + (v / 1e6).toFixed(2) + "M";
    if (Math.abs(v) >= 1e3) return "$" + (v / 1e3).toFixed(1) + "K";
    if (v !== 0 && Math.abs(v) < 0.01) return "$" + v.toPrecision(3);
    return "$" + v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function fmtPct(v) {
    if (v === null || v === undefined || isNaN(v)) return "—";
    return (v > 0 ? "+" : "") + v.toFixed(1) + "%";
  }
  function pctClass(v) { return v === null || v === undefined || isNaN(v) ? "" : v >= 0 ? "up" : "down"; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // ---------- scoring ----------
  function sparkVolatility(prices) {
    if (!prices || prices.length < 3) return null;
    var rets = [];
    for (var i = 1; i < prices.length; i++) {
      if (prices[i - 1] > 0) rets.push((prices[i] - prices[i - 1]) / prices[i - 1]);
    }
    if (rets.length < 2) return null;
    var mean = rets.reduce(function (a, b) { return a + b; }, 0) / rets.length;
    var varr = rets.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / rets.length;
    return Math.sqrt(varr); // per-step stdev
  }
  function scoreToken(t) {
    var ch24 = t.price_change_percentage_24h;
    var ch7 = t.price_change_percentage_7d_in_currency;
    var momentum = clamp(50 + 1.2 * (ch24 || 0) + 0.5 * (ch7 || 0), 0, 100);

    var turnover = t.market_cap > 0 ? t.total_volume / t.market_cap : 0;
    var liquidity = turnover > 0 ? clamp(50 + 28 * Math.log10(turnover / 0.02), 0, 100) : 0;

    var sv = sparkVolatility(t.sparkline_in_7d && t.sparkline_in_7d.price);
    var rangePct = t.current_price > 0 && t.high_24h && t.low_24h ? ((t.high_24h - t.low_24h) / t.current_price) * 100 : null;
    var volFromSpark = sv === null ? null : clamp(sv * 1400, 0, 100);
    var volFromRange = rangePct === null ? null : clamp(rangePct * 4, 0, 100);
    var volatility = volFromSpark !== null && volFromRange !== null
      ? 0.6 * volFromSpark + 0.4 * volFromRange
      : (volFromSpark !== null ? volFromSpark : (volFromRange !== null ? volFromRange : 50));

    var capRisk = t.market_cap > 0 ? clamp(100 - 22 * Math.log10(t.market_cap / 1e6), 5, 100) : 100;
    var athRisk = t.ath_change_percentage !== null && t.ath_change_percentage !== undefined
      ? clamp(-t.ath_change_percentage, 0, 100) : 50;
    var risk = clamp(0.35 * (100 - liquidity) + 0.30 * volatility + 0.20 * capRisk + 0.15 * athRisk, 0, 100);

    var radar = clamp(0.45 * momentum + 0.35 * liquidity + 0.20 * (100 - risk), 0, 100);
    return { momentum: momentum, liquidity: liquidity, volatility: volatility, risk: risk, radar: radar, turnover: turnover };
  }
  function enrich(list) {
    return list.filter(function (t) { return t && t.current_price > 0; }).map(function (t) {
      var s = scoreToken(t);
      t._m = s.momentum; t._l = s.liquidity; t._v = s.volatility; t._r = s.risk; t._radar = s.radar; t._turn = s.turnover;
      return t;
    });
  }

  // ---------- API ----------
  function apiKey() {
    try { return localStorage.getItem("ltr_cg_key") || CFG.COINGECKO_API_KEY || ""; } catch (e) { return CFG.COINGECKO_API_KEY || ""; }
  }
  function cgFetch(path) {
    var headers = {};
    var key = apiKey();
    if (key) headers["x-cg-demo-api-key"] = key;
    return fetch(CFG.API_BASE + path, { headers: headers }).then(function (res) {
      if (res.status === 429) { var e = new Error("rate_limited"); e.code = 429; throw e; }
      if (!res.ok) { var e2 = new Error("http_" + res.status); e2.code = res.status; throw e2; }
      return res.json();
    });
  }
  function marketsPath(extra) {
    return "/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=" + CFG.PER_PAGE +
      "&sparkline=true&price_change_percentage=24h,7d" + (extra || "");
  }
  function loadLive() {
    var jobs = CFG.PAGES.map(function (p) { return cgFetch(marketsPath("&page=" + p)); });
    jobs.push(cgFetch(marketsPath("&page=1&category=solana-ecosystem")));
    return Promise.allSettled(jobs).then(function (results) {
      var lt = [], sol = [], firstErr = null;
      results.forEach(function (r, i) {
        if (r.status === "fulfilled" && Array.isArray(r.value)) {
          if (i < CFG.PAGES.length) lt = lt.concat(r.value); else sol = r.value;
        } else if (r.status === "rejected" && !firstErr) firstErr = r.reason;
      });
      if (lt.length === 0 && sol.length === 0) throw firstErr || new Error("empty");
      state.solanaIds = {};
      sol.forEach(function (t) { state.solanaIds[t.id] = true; });
      state.longtail = enrich(lt);
      state.solana = enrich(sol);
      state.demo = false;
      state.loadedAt = new Date();
      return { partial: !!firstErr };
    });
  }
  function loadDemo() {
    var sample = (window.LTR_SAMPLE || []).slice();
    state.solanaIds = {};
    sample.forEach(function (t) { if (t._solana) state.solanaIds[t.id] = true; });
    state.longtail = enrich(sample.slice());
    state.solana = enrich(sample.filter(function (t) { return t._solana; }));
    state.demo = true;
    state.loadedAt = new Date();
  }
  // Static CoinGecko Analyst snapshot (snapshot.json): on-chain enrichment +
  // automatic fallback when the live API is rate-limited or unreachable.
  function fetchSnapshot() {
    return fetch("snapshot.json").then(function (res) {
      if (!res.ok) throw new Error("snapshot_" + res.status);
      return res.json();
    });
  }
  function applySnapshot(snap) {
    state.onchain = snap.onchain || {};
    state.snapshotAt = snap.generated_at || null;
  }
  function loadSnapshot() {
    return fetchSnapshot().then(function (snap) {
      applySnapshot(snap);
      state.solanaIds = {};
      (snap.solana || []).forEach(function (t) { state.solanaIds[t.id] = true; });
      state.longtail = enrich((snap.longtail || []).slice());
      state.solana = enrich((snap.solana || []).slice());
      state.demo = false;
      state.snapshot = true;
      state.loadedAt = new Date();
      if (!state.longtail.length && !state.solana.length) throw new Error("snapshot_empty");
    });
  }

  // ---------- rendering ----------
  function barHTML(v, color) {
    return '<span class="meter"><span class="bar"><i style="width:' + clamp(v, 0, 100).toFixed(0) + '%;background:' + color + '"></i></span>' + Math.round(v) + "</span>";
  }
  function riskClass(r) { return r < 40 ? "risk-low" : r <= 65 ? "risk-med" : "risk-high"; }
  // Quick-scan signal tags derived from the component scores (max 3, priority order).
  function signalTags(t) {
    var tags = [];
    var ch7 = t.price_change_percentage_7d_in_currency;
    if (ch7 !== null && ch7 !== undefined && ch7 > 50) tags.push({ label: "🔥 7d Surge", cls: "tag-hot" });
    if (t._m >= 75) tags.push({ label: "🚀 High Momentum", cls: "tag-hot" });
    else if (t._m <= 25) tags.push({ label: "🧊 Weak Momentum", cls: "tag-cold" });
    if (t._l < 25) tags.push({ label: "💧 Low Liquidity", cls: "tag-warn" });
    else if (t._l >= 80) tags.push({ label: "🌊 Deep Liquidity", cls: "tag-good" });
    if (t._v >= 70) tags.push({ label: "⚡ High Volatility", cls: "tag-warn" });
    if (t._r > 70) tags.push({ label: "⚠ High Risk", cls: "tag-bad" });
    else if (t._r < 35) tags.push({ label: "🛡 Lower Risk", cls: "tag-good" });
    if (t.ath_change_percentage !== null && t.ath_change_percentage !== undefined && t.ath_change_percentage < -80) tags.push({ label: "📉 Deep Drawdown", cls: "tag-cold" });
    return tags.slice(0, 3);
  }
  function tagsHTML(t) {
    var tags = signalTags(t);
    if (!tags.length) return "";
    return '<span class="tags">' + tags.map(function (g) { return '<span class="tag ' + g.cls + '">' + g.label + "</span>"; }).join("") + "</span>";
  }
  function starHTML(t) {
    var on = isWatched(t.id);
    return '<button type="button" class="star-btn' + (on ? " on" : "") + '" data-watch="' + escapeHTML(t.id) + '" aria-pressed="' + (on ? "true" : "false") + '" title="' + (on ? "Remove from watchlist" : "Add to watchlist") + '">' + (on ? "★" : "☆") + "</button>";
  }
  function sparkSVG(prices) {
    if (!prices || prices.length < 2) return '<span class="muted">—</span>';
    var step = Math.max(1, Math.floor(prices.length / 24));
    var pts = [];
    for (var i = 0; i < prices.length; i += step) pts.push(prices[i]);
    var min = Math.min.apply(null, pts), max = Math.max.apply(null, pts);
    var range = max - min || 1;
    var w = 84, h = 26;
    var d = pts.map(function (p, i) {
      return (i / (pts.length - 1) * w).toFixed(1) + "," + (h - 2 - ((p - min) / range) * (h - 4)).toFixed(1);
    }).join(" ");
    var up = pts[pts.length - 1] >= pts[0];
    return '<svg width="' + w + '" height="' + h + '" aria-hidden="true"><polyline points="' + d + '" fill="none" stroke="' + (up ? "#2ee6a8" : "#ff6b81") + '" stroke-width="1.6"/></svg>';
  }
  function currentList() { return state.view === "solana" ? state.solana : state.longtail; }
  function applyFilters(list) {
    var q = $("searchInput").value.trim().toLowerCase();
    var cap = $("capFilter").value, risk = $("riskFilter").value, trend = $("trendFilter").value;
    return list.filter(function (t) {
      if (state.watchOnly && !isWatched(t.id)) return false;
      if (q && (t.name.toLowerCase().indexOf(q) === -1 && t.symbol.toLowerCase().indexOf(q) === -1)) return false;
      var mc = t.market_cap || 0;
      if (cap === "micro" && !(mc < 1e7)) return false;
      if (cap === "small" && !(mc >= 1e7 && mc < 1e8)) return false;
      if (cap === "mid" && !(mc >= 1e8 && mc < 1e9)) return false;
      if (cap === "large" && !(mc >= 1e9)) return false;
      if (risk === "low" && !(t._r < 40)) return false;
      if (risk === "med" && !(t._r >= 40 && t._r <= 65)) return false;
      if (risk === "high" && !(t._r > 65)) return false;
      if (trend === "up" && !(t.price_change_percentage_24h > 0)) return false;
      if (trend === "down" && !(t.price_change_percentage_24h < 0)) return false;
      if (trend === "hot" && !(t.price_change_percentage_7d_in_currency > 20)) return false;
      return true;
    });
  }
  function applySort(list) {
    var s = $("sortSelect").value;
    var key = { radar: "_radar", momentum: "_m", liquidity: "_l", volatility: "_v", mcap: "market_cap", change24: "price_change_percentage_24h", change7: "price_change_percentage_7d_in_currency", volume: "total_volume" }[s];
    return list.slice().sort(function (a, b) {
      if (s === "riskAsc") return a._r - b._r;
      return (b[key] || 0) - (a[key] || 0);
    });
  }
  function render() {
    var list = applySort(applyFilters(currentList()));
    var body = $("tokenBody");
    body.innerHTML = "";
    $("emptyState").classList.toggle("hidden", list.length > 0);
    list.forEach(function (t, i) {
      var tr = document.createElement("tr");
      tr.setAttribute("tabindex", "0");
      tr.setAttribute("aria-label", t.name + " detail");
      var isSol = !!state.solanaIds[t.id];
      tr.innerHTML =
        "<td>" + (t.market_cap_rank || (i + 1)) + "</td>" +
        '<td><div class="token-cell">' + starHTML(t) + (t.image ? '<img src="' + t.image + '" alt="" loading="lazy">' : "") +
        '<div><span class="token-name">' + escapeHTML(t.name) + "</span>" + (isSol ? '<span class="sol-tag">SOLANA</span>' : "") +
        '<br><span class="token-sym">' + escapeHTML(t.symbol) + "</span>" + tagsHTML(t) + "</div></div></td>" +
        "<td>" + fmtUSD(t.current_price) + "</td>" +
        '<td class="' + pctClass(t.price_change_percentage_24h) + '">' + fmtPct(t.price_change_percentage_24h) + "</td>" +
        '<td class="' + pctClass(t.price_change_percentage_7d_in_currency) + '">' + fmtPct(t.price_change_percentage_7d_in_currency) + "</td>" +
        "<td>" + fmtUSD(t.market_cap, 0) + "</td>" +
        "<td>" + fmtUSD(t.total_volume, 0) + "</td>" +
        "<td>" + sparkSVG(t.sparkline_in_7d && t.sparkline_in_7d.price) + "</td>" +
        "<td>" + barHTML(t._m, "#2ee6a8") + "</td>" +
        "<td>" + barHTML(t._l, "#4cc9f0") + "</td>" +
        "<td>" + barHTML(t._v, "#ffd166") + "</td>" +
        '<td class="' + riskClass(t._r) + '"><strong>' + Math.round(t._r) + "</strong></td>" +
        '<td><span class="score-pill">' + Math.round(t._radar) + "</span></td>";
      tr.addEventListener("click", function () { openDetail(t); });
      tr.addEventListener("keydown", function (e) { if (e.key === "Enter") openDetail(t); });
      var star = tr.querySelector(".star-btn");
      if (star) star.addEventListener("click", function (e) {
        e.stopPropagation();
        toggleWatch(t.id);
        render();
      });
      body.appendChild(tr);
    });
    $("tableNote").textContent = list.length + " tokens shown · " +
      (state.watchOnly ? "Watchlist only (" + watchCount() + " starred) · " : "") +
      (state.view === "solana" ? "Solana ecosystem (CoinGecko category)" : "Long-tail universe: market-cap ranks 251–750") +
      (state.demo ? " · SAMPLE DATA (demo mode)" : " · Live CoinGecko data") +
      (state.loadedAt ? " · Loaded " + state.loadedAt.toLocaleTimeString() : "");
    renderStats();
    renderSpotlight();
  }
  function renderStats() {
    var all = state.longtail;
    $("statCount").textContent = all.length || "—";
    $("statSolana").textContent = state.solana.length || "—";
    $("statGainers").textContent = all.filter(function (t) { return t.price_change_percentage_24h > 0; }).length || "—";
    $("statUpdated").textContent = state.loadedAt ? state.loadedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—";
  }
  function renderSpotlight() {
    var top = state.longtail.slice().sort(function (a, b) { return b._radar - a._radar; }).slice(0, 3);
    if (!top.length) { $("spotlightBody").innerHTML = '<p class="muted">No signals yet.</p>'; return; }
    $("spotlightBody").innerHTML = top.map(function (t) {
      return '<div class="spot-item"><span><strong>' + escapeHTML(t.name) + '</strong> <span class="token-sym">' + escapeHTML(t.symbol) + '</span></span><span><span class="score-pill">' + Math.round(t._radar) + '</span> <span class="' + pctClass(t.price_change_percentage_7d_in_currency) + '">7d ' + fmtPct(t.price_change_percentage_7d_in_currency) + "</span></span></div>";
    }).join("") + '<p class="muted" style="font-size:.8rem;margin:8px 0 0">Highest Radar Scores in the long-tail universe right now. Screening aid only — not financial advice.</p>';
  }
  function escapeHTML(s) { return String(s || "").replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // ---------- detail ----------
  function drawChart(canvas, prices) {
    var ctx = canvas.getContext("2d");
    var w = canvas.width = canvas.clientWidth * 2, h = canvas.height = 360;
    ctx.clearRect(0, 0, w, h);
    if (!prices || prices.length < 2) { ctx.fillStyle = "#93a4bd"; ctx.font = "28px sans-serif"; ctx.fillText("No sparkline data", 30, 60); return; }
    var min = Math.min.apply(null, prices), max = Math.max.apply(null, prices), range = max - min || 1;
    ctx.strokeStyle = prices[prices.length - 1] >= prices[0] ? "#2ee6a8" : "#ff6b81";
    ctx.lineWidth = 3; ctx.beginPath();
    prices.forEach(function (p, i) {
      var x = 20 + (i / (prices.length - 1)) * (w - 40);
      var y = h - 30 - ((p - min) / range) * (h - 60);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = "#93a4bd"; ctx.font = "22px sans-serif";
    ctx.fillText("7d high " + fmtUSD(max), 20, 30);
    ctx.fillText("7d low " + fmtUSD(min), 20, h - 8);
  }
  function openDetail(t) {
    var panel = $("detailPanel");
    panel.classList.remove("hidden");
    var isSol = !!state.solanaIds[t.id];
    var solscanHTML = isSol
      ? '<span class="muted" id="solscanSlot">Verifying Solana contract via CoinGecko…</span>'
      : '<span class="muted">Not identified as a Solana-ecosystem token — no Solscan link generated.</span>';
    $("detailBody").innerHTML =
      '<div class="detail-head">' + (t.image ? '<img src="' + t.image + '" alt="">' : "") +
      "<div><h2>" + escapeHTML(t.name) + ' <span class="token-sym">' + escapeHTML(t.symbol) + "</span>" + (isSol ? '<span class="sol-tag">SOLANA</span>' : "") + starHTML(t) + "</h2>" + tagsHTML(t) +
      '<p class="muted" style="margin:2px 0">Rank #' + (t.market_cap_rank || "—") + " · " + fmtUSD(t.current_price) + ' · <span class="' + pctClass(t.price_change_percentage_24h) + '">24h ' + fmtPct(t.price_change_percentage_24h) + '</span> · <span class="' + pctClass(t.price_change_percentage_7d_in_currency) + '">7d ' + fmtPct(t.price_change_percentage_7d_in_currency) + "</span></p></div></div>" +
      '<div class="detail-grid"><div><canvas id="detailChart"></canvas>' +
      '<div class="breakdown"><h3>Score breakdown — why this Radar Score?</h3>' +
      '<p class="formula">Radar = 0.45 × Momentum + 0.35 × Liquidity + 0.20 × (100 − Risk) = <strong>' + Math.round(t._radar) + "</strong></p>" +
      breakdownRow("Momentum", t._m, "#2ee6a8", "weight 45%", 0.45 * t._m) +
      breakdownRow("Liquidity", t._l, "#4cc9f0", "weight 35%", 0.35 * t._l) +
      breakdownRow("Volatility", t._v, "#ffd166", "feeds Risk (30%)", null) +
      breakdownRow("Risk", t._r, "#ff6b81", "inverted, weight 20%", 0.20 * (100 - t._r)) +
      breakdownRow("Radar Score", t._radar, "#2ee6a8", "total", t._radar) +
      '<p class="muted breakdown-note">Contribution = weight × component score, in Radar points. Volatility has no direct weight — it raises Risk, which is then inverted. Risk itself = 35% illiquidity + 30% volatility + 20% small-cap + 15% ATH drawdown.</p></div></div>' +
      '<div class="kv">' +
      kv("Market Cap", fmtUSD(t.market_cap, 0)) + kv("24h Volume", fmtUSD(t.total_volume, 0)) +
      kv("Turnover (Vol/MCap)", (t._turn * 100).toFixed(2) + "%") + kv("24h Range", fmtUSD(t.low_24h) + " – " + fmtUSD(t.high_24h)) +
      kv("All-Time High", fmtUSD(t.ath) + " (" + fmtPct(t.ath_change_percentage) + ")") + kv("All-Time Low", fmtUSD(t.atl) + " (" + fmtPct(t.atl_change_percentage) + ")") +
      kv("Circulating Supply", t.circulating_supply ? Number(t.circulating_supply).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "—") +
      kv("Total Supply", t.total_supply ? Number(t.total_supply).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "—") +
      onchainHTML(t) +
      "</div></div>" +
      '<div class="links"><a class="link-btn" href="https://www.coingecko.com/en/coins/' + encodeURIComponent(t.id) + '" target="_blank" rel="noopener">View on CoinGecko ↗</a>' +
      '<span id="solscanWrap">' + solscanHTML + "</span></div>" +
      '<p class="muted" style="font-size:.82rem">Scores are heuristic screening aids, not financial advice. Verify contract addresses on-chain before any transaction.</p>';
    drawChart($("detailChart"), t.sparkline_in_7d && t.sparkline_in_7d.price);
    var dStar = $("detailBody").querySelector(".star-btn");
    if (dStar) dStar.addEventListener("click", function () { toggleWatch(t.id); openDetail(t); render(); });
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
    if (isSol && !state.demo && state.snapshot && state.onchain && state.onchain[t.id] && state.onchain[t.id].address) {
      var w = $("solscanWrap");
      if (w) { var a2 = state.onchain[t.id].address; w.innerHTML = '<a class="link-btn solana" href="https://solscan.io/token/' + encodeURIComponent(a2) + '" target="_blank" rel="noopener">◎ View on Solscan ↗</a> <span class="muted" style="font-size:.8rem">Contract: ' + escapeHTML(a2.slice(0, 6)) + "…" + escapeHTML(a2.slice(-4)) + " (CoinGecko snapshot)</span>"; }
    } else if (isSol && !state.demo) verifySolana(t);
    if (isSol && state.demo) {
      var slot = $("solscanWrap");
      if (slot) slot.innerHTML = '<span class="muted">Demo mode: Solscan verification requires live data.</span>';
    }
  }
  function breakdownRow(label, v, color, weightLabel, contribution) {
    var contrib = contribution === null || contribution === undefined
      ? '<span class="contrib muted">via Risk</span>'
      : '<span class="contrib">+' + contribution.toFixed(1) + " pts</span>";
    return '<div class="row"><label>' + label + '<span class="weight">' + weightLabel + '</span></label><span class="bar"><i style="width:' + clamp(v, 0, 100).toFixed(0) + '%;background:' + color + '"></i></span><strong>' + Math.round(v) + "</strong>" + contrib + "</div>";
  }
  function kv(k, v) { return "<div><span>" + k + "</span><b>" + v + "</b></div>"; }
  function onchainHTML(t) {
    var oc = state.onchain && state.onchain[t.id];
    if (!oc) return "";
    var when = state.snapshotAt ? new Date(state.snapshotAt).toLocaleDateString("en-US") : "";
    var html = "";
    if (oc.reserve_usd !== null && oc.reserve_usd !== undefined) html += kv("DEX Liquidity (on-chain)", fmtUSD(Number(oc.reserve_usd), 0));
    if (oc.volume24h_usd !== null && oc.volume24h_usd !== undefined) html += kv("DEX Volume 24h (on-chain)", fmtUSD(Number(oc.volume24h_usd), 0));
    if (html) html += '<p class="muted" style="font-size:.8rem;margin:4px 0">On-chain fields: CoinGecko Analyst snapshot' + (when ? ", " + when : "") + ".</p>";
    return html;
  }
  function verifySolana(t) {
    var wrap = $("solscanWrap");
    function apply(addr) {
      if (!wrap) return;
      if (addr) {
        wrap.innerHTML = '<a class="link-btn solana" href="https://solscan.io/token/' + encodeURIComponent(addr) + '" target="_blank" rel="noopener">◎ View on Solscan ↗</a> <span class="muted" style="font-size:.8rem">Contract: ' + escapeHTML(addr.slice(0, 6)) + "…" + escapeHTML(addr.slice(-4)) + " (verified via CoinGecko platforms)</span>";
      } else {
        wrap.innerHTML = '<span class="muted">CoinGecko lists this in the Solana ecosystem but returned no Solana contract address — no Solscan link generated.</span>';
      }
    }
    if (state.detailCache[t.id] !== undefined) { apply(state.detailCache[t.id]); return; }
    cgFetch("/coins/" + encodeURIComponent(t.id) + "?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false")
      .then(function (d) {
        var addr = d && d.platforms && d.platforms.solana ? d.platforms.solana : null;
        state.detailCache[t.id] = addr;
        apply(addr);
      })
      .catch(function () {
        if (wrap) wrap.innerHTML = '<span class="muted">Could not verify the Solana contract right now (API limit or network). Try again shortly — no unverified link was generated.</span>';
      });
  }

  // ---------- status / errors ----------
  function setBadge(mode) {
    var b = $("dataBadge");
    if (mode === "live") { b.textContent = "● Live · CoinGecko"; b.className = "badge badge-live"; }
    else if (mode === "sample") { b.textContent = "● Sample data (demo)"; b.className = "badge badge-sample"; }
    else if (mode === "snapshot") { b.textContent = "● Snapshot · CoinGecko Analyst"; b.className = "badge badge-sample"; }
    else if (mode === "error") { b.textContent = "● Connection issue"; b.className = "badge badge-error"; }
    else { b.textContent = "Connecting…"; b.className = "badge badge-live"; }
  }
  function showStatus(html, kind) {
    var box = $("statusBox");
    box.innerHTML = html;
    box.className = "status " + (kind === "error" ? "status-error" : "status-warn");
    box.classList.remove("hidden");
  }
  function hideStatus() { $("statusBox").classList.add("hidden"); }
  function describeError(err) {
    if (err && err.code === 429) return "CoinGecko rate limit reached (HTTP 429). The public endpoint allows only a few requests per minute. Wait ~60 seconds and retry, or add a free Demo API key in Settings.";
    if (err && err.code) return "CoinGecko returned HTTP " + err.code + ". Please retry in a moment.";
    return "Could not reach the CoinGecko API (network error or empty response). Check your connection and retry.";
  }
  function load() {
    $("loadingState").classList.remove("hidden");
    $("tokenBody").innerHTML = "";
    hideStatus();
    if ($("demoModeToggle").checked) {
      loadDemo();
      setBadge("sample");
      showStatus("Demo mode is on: showing clearly-labeled sample data. Turn it off in Settings for live CoinGecko data.", "warn");
      $("loadingState").classList.add("hidden");
      render();
      return;
    }
    setBadge("connecting");
    state.snapshot = false;
    loadLive().then(function (res) {
      setBadge("live");
      if (res.partial) showStatus("Some data sources were rate-limited, so this view may be partial. Retry shortly or add an API key in Settings for higher limits.", "warn");
      $("loadingState").classList.add("hidden");
      render();
      // Enrich token details with on-chain snapshot data in the background.
      fetchSnapshot().then(function (snap) { applySnapshot(snap); }).catch(function () {});
    }).catch(function (err) {
      // Automatic fallback: static Analyst snapshot instead of an empty page.
      loadSnapshot().then(function () {
        setBadge("snapshot");
        $("loadingState").classList.add("hidden");
        var when = state.snapshotAt ? new Date(state.snapshotAt).toLocaleString("en-US") : "an earlier capture";
        showStatus("<strong>Live data unavailable</strong> (" + (err && err.code === 429 ? "rate limit" : "connection issue") + "). Showing the CoinGecko Analyst snapshot captured " + when + " — real market data, not sample data. <button class=\"btn\" id=\"retryBtn\" type=\"button\">Retry live</button>", "warn");
        var r = $("retryBtn"); if (r) r.addEventListener("click", load);
        render();
      }).catch(function () {
        setBadge("error");
        $("loadingState").classList.add("hidden");
        showStatus("<strong>Live data unavailable.</strong> " + describeError(err) +
          ' <button class="btn" id="retryBtn" type="button">Retry</button> <button class="btn btn-ghost" id="useSampleBtn" type="button">Use sample data</button>', "error");
        var r = $("retryBtn"); if (r) r.addEventListener("click", load);
        var u = $("useSampleBtn"); if (u) u.addEventListener("click", function () { $("demoModeToggle").checked = true; load(); });
        $("emptyState").classList.remove("hidden");
        $("tableNote").textContent = "No live data loaded. Sample data is available as an explicit fallback and is never presented as live.";
      });
    });
  }

  // ---------- CSV export ----------
  function csvCell(v) {
    if (v === null || v === undefined) return "";
    var s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function num(v, digits) {
    if (v === null || v === undefined || isNaN(v)) return "";
    return Number(v).toFixed(digits === undefined ? 2 : digits);
  }
  function exportCSV() {
    var list = applySort(applyFilters(currentList()));
    if (!list.length) { showStatus("Nothing to export: the current filters match no tokens.", "warn"); return; }
    var header = ["rank", "name", "symbol", "price_usd", "change_24h_pct", "change_7d_pct", "market_cap_usd", "volume_24h_usd", "momentum", "liquidity", "volatility", "risk", "radar_score", "turnover_pct", "signals", "solana_ecosystem", "watchlisted", "data_mode"];
    var lines = [header.join(",")];
    list.forEach(function (t, i) {
      lines.push([
        t.market_cap_rank || (i + 1),
        csvCell(t.name),
        csvCell(t.symbol),
        num(t.current_price, 8),
        num(t.price_change_percentage_24h),
        num(t.price_change_percentage_7d_in_currency),
        num(t.market_cap, 0),
        num(t.total_volume, 0),
        num(t._m, 1),
        num(t._l, 1),
        num(t._v, 1),
        num(t._r, 1),
        num(t._radar, 1),
        num(t._turn * 100, 3),
        csvCell(signalTags(t).map(function (g) { return g.label; }).join("; ")),
        state.solanaIds[t.id] ? "yes" : "no",
        isWatched(t.id) ? "yes" : "no",
        state.demo ? "sample" : (state.snapshot ? "snapshot" : "live"),
      ].join(","));
    });
    var blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    var d = new Date();
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    var name = "long-tail-radar-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + ".csv";
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // ---------- wiring ----------
  document.querySelectorAll(".tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      document.querySelectorAll(".tab").forEach(function (x) { x.classList.remove("active"); });
      tab.classList.add("active");
      state.view = tab.getAttribute("data-view");
      $("detailPanel").classList.add("hidden");
      render();
    });
  });
  ["searchInput", "capFilter", "riskFilter", "trendFilter", "sortSelect"].forEach(function (id) {
    $(id).addEventListener("input", render);
    $(id).addEventListener("change", render);
  });
  $("resetFiltersBtn").addEventListener("click", function () {
    $("searchInput").value = ""; $("capFilter").value = "all"; $("riskFilter").value = "all"; $("trendFilter").value = "all"; $("sortSelect").value = "radar";
    state.watchOnly = false; updateWatchButton();
    render();
  });
  $("watchOnlyBtn").addEventListener("click", function () {
    state.watchOnly = !state.watchOnly;
    updateWatchButton();
    render();
  });
  $("exportCsvBtn").addEventListener("click", exportCSV);
  updateWatchButton();
  $("refreshBtn").addEventListener("click", load);
  $("settingsBtn").addEventListener("click", function () { $("settingsPanel").classList.toggle("hidden"); });
  $("saveKeyBtn").addEventListener("click", function () {
    var v = $("apiKeyInput").value.trim();
    try { if (v) localStorage.setItem("ltr_cg_key", v); else localStorage.removeItem("ltr_cg_key"); } catch (e) {}
    $("apiKeyInput").value = "";
    showStatus(v ? "API key saved in this browser. Reloading live data…" : "API key cleared. Reloading with the public endpoint…", "warn");
    load();
  });
  $("clearKeyBtn").addEventListener("click", function () {
    try { localStorage.removeItem("ltr_cg_key"); } catch (e) {}
    $("apiKeyInput").value = "";
    load();
  });
  $("demoModeToggle").addEventListener("change", load);
  $("closeDetailBtn").addEventListener("click", function () { $("detailPanel").classList.add("hidden"); });

  load();
})();
