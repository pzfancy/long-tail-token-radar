# Long Tail Radar 📡

**Small-cap token discovery beyond the top 250** — a static analytics prototype built for the [Superteam × CoinGecko Long Tail Hackathon](https://superteam.fun/earn/hackathon/long-tail) (Analytics, Data & Media track).

Most dashboards stop at the top 100. Long Tail Radar scans market-cap ranks **251–750** plus the **Solana ecosystem**, and scores every token on momentum, liquidity, volatility and risk so promising small caps surface before they trend.

![Cover](assets/cover.png)

## Features

- **Live CoinGecko data** — `/coins/markets` with 7-day sparklines; long-tail universe (pages 2–3 at 250/page) and a Solana-ecosystem view (`category=solana-ecosystem`).
- **Four transparent scores (0–100)** — Momentum, Liquidity, Volatility, Risk, combined into a Radar Score. Formulas are documented in the in-page Methodology section.
- **Ranking table** with sparklines, search, market-cap / risk / trend filters, and 9 sort modes.
- **Signal tags** — each row carries up to three quick-scan badges derived from the component scores (🔥 7d Surge, 🚀 High Momentum, 💧 Low Liquidity, ⚡ High Volatility, ⚠ High Risk, 🛡 Lower Risk, 📉 Deep Drawdown, …).
- **Watchlist** — star any token (row or detail view) to track it; the watchlist persists in `localStorage` (`ltr_watchlist`) and a "Watchlist only" toggle filters the table to starred tokens.
- **CSV export** — one click downloads the current filtered/sorted view (rank, name, symbol, price, 24h/7d change, market cap, volume, all four component scores, Radar Score, turnover, signal tags, Solana/watchlist flags, live-vs-sample mode) as a UTF-8 CSV for spreadsheet analysis.
- **Token detail view** — 7-day chart, ATH/ATL, supply, turnover, and an explainable **score breakdown**: each component shows its bar, raw score, weight in the Radar formula (Momentum 45%, Liquidity 35%, inverted Risk 20%; Volatility feeds Risk at 30%) and its contribution in Radar points, so every ranking can be audited at a glance.
- **Verified Solscan links** — generated only after `/coins/{id}` confirms a Solana platform contract address. Never guessed from a symbol.
- **Graceful degradation** — public-endpoint rate-limit handling (HTTP 429 messaging, retry), optional user-supplied API key (browser-local storage only), and an explicitly labeled sample-data demo mode.
- **Zero backend** — pure HTML/CSS/JS. No wallet, no tracking, no build step. Fully responsive for mobile.

## Run locally

```bash
cd long-tail-prototype
python3 -m http.server 8000
# open http://localhost:8000
```

Any static host works (GitHub Pages, Netlify, Vercel, IPFS…). Opening `index.html` directly via `file://` also works in most browsers, but a local server is recommended.

## CoinGecko API key (optional)

The app works without a key via the public endpoint, which is rate-limited (a few requests/minute). For smoother use:

1. Get a free Demo key at <https://www.coingecko.com/en/api>.
2. Click **⚙ Settings** in the app and paste the key. It is stored only in your browser's `localStorage` and sent as the `x-cg-demo-api-key` header.
3. Alternatively, set `COINGECKO_API_KEY` in `config.js` for a private deployment — **never commit a real key to a public repo**.

## Scoring methodology (summary)

| Score | Formula |
|---|---|
| Momentum | `50 + 1.2 × 24h% + 0.5 × 7d%`, clamped 0–100 |
| Liquidity | turnover `volume ÷ market cap`, log-scaled around a 2% baseline |
| Volatility | 60% sparkline return stdev + 40% 24h high–low range |
| Risk | 35% illiquidity + 30% volatility + 20% small-cap + 15% ATH drawdown |
| Radar Score | `0.45 × Momentum + 0.35 × Liquidity + 0.20 × (100 − Risk)` |

Scores are heuristic screening aids, **not financial advice**. Data can be delayed or incomplete; always verify on-chain.

## Project structure

```
long-tail-prototype/
├── index.html        # page structure + methodology
├── style.css         # responsive dark radar theme
├── app.js            # data loading, scoring, rendering, detail view
├── config.js         # API base / key placeholder / universe settings
├── sample-data.js    # clearly-labeled demo fallback data
├── assets/           # cover.png (1200×630) + cover.svg source
├── demo-script.md    # 1–3 minute demo video script
├── x-post.md         # launch post draft
└── transcripts/      # agent build log & verification notes
```

## Submission checklist (for the human submitter)

- [ ] Create the public GitHub repo and push this folder
- [ ] Deploy (GitHub Pages works out of the box) and add the live URL here
- [ ] Record the 1–3 min demo video using `demo-script.md`
- [x] Cover art ready: `assets/cover.png` (1200×630, source `assets/cover.svg`)
- [ ] Publish the X post from `x-post.md` and link it in the submission
- [ ] Submit on Superteam Earn before **2026-12-16 07:59 CST**

## License

MIT — do whatever you like; attribution appreciated. Data © CoinGecko.

## Update (Dec 10): Analyst snapshot layer

Using the hackathon's CoinGecko Analyst access, the site now ships a static
`snapshot.json` captured from the Analyst API: the same 500-token long-tail
universe plus on-chain DEX liquidity and 24h DEX volume for 249 Solana tokens
(CoinGecko Onchain endpoints). Live Demo data remains primary; if the live API
is rate-limited or unreachable, the page automatically falls back to the
timestamped snapshot instead of an empty table, and token details show the
on-chain fields with their source and capture date. The Analyst key itself is
never shipped to the browser — only the captured data is.
