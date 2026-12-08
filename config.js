// Long Tail Radar — configuration placeholder.
// Leave empty to use the CoinGecko public endpoint (rate-limited).
// Users can also paste their own Demo/Pro key in the in-page Settings panel;
// it is stored only in their browser localStorage and never committed here.
window.LTR_CONFIG = {
  COINGECKO_API_KEY: "",
  API_BASE: "https://api.coingecko.com/api/v3",
  // Long-tail universe: market-cap ranks beyond the top 250 (pages 2-3 at 250/page).
  PAGES: [2, 3],
  PER_PAGE: 250,
};
