async function syncServerDefaults() {
  try {
    const response = await fetch("/api/config", { cache: "no-store" });
    if (!response.ok) return;

    const serverConfig = await response.json();
    const versionKey = "techStockRadarHoldingsVersion";
    const currentVersion = localStorage.getItem(versionKey);
    const hasServerUpdate = !!(serverConfig?.holdingsVersion && currentVersion !== serverConfig.holdingsVersion);

    if (!hasServerUpdate) return;

    const serverHoldings = serverConfig?.holdings?.join("\n") || "";
    const serverRanges = serverConfig?.externalRanges?.join("\n") || "";

    if (serverHoldings) {
      els.holdingsInput.value = normalizeKnownHoldingCostsText(serverHoldings);
      localStorage.setItem("techStockRadarHoldings", els.holdingsInput.value);
    }
    if (serverRanges) {
      els.externalRangesInput.value = serverRanges;
      localStorage.setItem("techStockRadarExternalRanges", els.externalRangesInput.value);
    }

    localStorage.setItem(versionKey, serverConfig.holdingsVersion);
    state.holdings = parseHoldings();
    state.externalRanges = parseExternalRanges();
    state.symbols = [...new Set([...(serverConfig?.symbols || state.symbols), ...state.holdings.map((item) => item.symbol)])];
    els.symbolsInput.value = state.symbols.join(", ");
    renderHoldings();

    fetchQuotes().catch((error) => {
      setConnection("bad", "绂荤嚎");
      console.error(error);
    });
  } catch (error) {
    console.error(error);
  }
}

syncServerDefaults();
