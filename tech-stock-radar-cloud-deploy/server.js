const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT || 4173);
const PUBLIC_DIR = path.join(__dirname, "public");
const DEFAULT_SYMBOLS = [
  "NVDA",
  "MSFT",
  "AAPL",
  "GOOGL",
  "META",
  "AVGO",
  "AMD",
  "TSM",
  "CRM",
  "NOW",
  "PANW",
  "CRWD",
  "QQQ",
  "XLK",
  "SMH"
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(body);
}

function sendFile(res, pathname) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath);
    res.writeHead(200, {
      "content-type": MIME_TYPES[ext] || "application/octet-stream",
      "cache-control": "no-store"
    });
    res.end(data);
  });
}

function cleanSymbols(input) {
  const raw = input || DEFAULT_SYMBOLS.join(",");
  return raw
    .split(",")
    .map((symbol) => symbol.trim().toUpperCase().replace(/[^A-Z0-9.-]/g, ""))
    .filter(Boolean)
    .slice(0, 40);
}

async function fetchYahooJson(url) {
  const response = await fetch(url, {
    headers: {
      "accept": "application/json,text/plain,*/*",
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36"
    }
  });

  if (!response.ok) {
    throw new Error(`Yahoo Finance returned ${response.status}`);
  }

  return response.json();
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: {
      "accept": "text/csv,text/plain,*/*",
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36"
    }
  });

  if (!response.ok) {
    throw new Error(`Data source returned ${response.status}`);
  }

  return response.text();
}

function parseCsv(text) {
  const [headerLine, ...lines] = text.trim().split(/\r?\n/);
  const headers = headerLine.split(",");
  return lines
    .map((line) => {
      const values = line.split(",");
      return Object.fromEntries(headers.map((header, index) => [header, values[index]]));
    })
    .filter((row) => row.Close && row.Close !== "N/D" && (!row.Symbol || row.Symbol !== "N/D"));
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function stooqSymbol(symbol) {
  if (["QQQ", "XLK", "SMH", "SPY"].includes(symbol)) {
    return symbol.toLowerCase() + ".us";
  }

  return symbol.includes(".") ? symbol.toLowerCase() : symbol.toLowerCase() + ".us";
}

async function fetchStooqQuotes(symbols) {
  const stooqSymbols = symbols.map((symbol) => encodeURIComponent(stooqSymbol(symbol))).join("+");
  let csv;
  try {
    csv = await fetchText(`https://stooq.com/q/l/?s=${stooqSymbols}&f=sd2t2ohlcv&h&e=csv`);
  } catch {
    return fetchHistoricalCloseQuotes(symbols);
  }

  const rows = parseCsv(csv);
  if (!rows.length) {
    return fetchHistoricalCloseQuotes(symbols);
  }
  const historyBySymbol = await Promise.all(
    rows.map(async (row) => {
      const symbol = row.Symbol.replace(/\.US$/i, "").toUpperCase();
      try {
        const chart = await fetchYahooChart(symbol);
        const quote = chart.result?.[0]?.indicators?.quote?.[0];
        const meta = chart.result?.[0]?.meta || {};
        const close = quote?.close?.filter((value) => Number.isFinite(value)) || [];
        const volume = quote?.volume?.filter((value) => Number.isFinite(value)) || [];
        const recentVolume = volume.slice(-21, -1);
        const avgVolume20 = recentVolume.length
          ? recentVolume.reduce((sum, value) => sum + value, 0) / recentVolume.length
          : null;
        const previousClose = meta.chartPreviousClose || (close.length > 1 ? close[close.length - 2] : null);
        return [symbol, { avgVolume20, previousClose }];
      } catch {
        return [symbol, { avgVolume20: null, previousClose: null }];
      }
    })
  );
  const history = Object.fromEntries(historyBySymbol);

  return rows.map((row) => {
    const symbol = row.Symbol.replace(/\.US$/i, "").toUpperCase();
    const open = toNumber(row.Open);
    const price = toNumber(row.Close);
    const previousClose = history[symbol]?.previousClose;
    const changePercent = previousClose && price ? ((price - previousClose) / previousClose) * 100 : open && price ? ((price - open) / open) * 100 : 0;

    return {
      symbol,
      shortName: symbol,
      regularMarketPrice: price,
      regularMarketOpen: open,
      regularMarketDayHigh: toNumber(row.High),
      regularMarketDayLow: toNumber(row.Low),
      regularMarketVolume: toNumber(row.Volume),
      averageDailyVolume3Month: history[symbol]?.avgVolume20,
      regularMarketPreviousClose: previousClose,
      regularMarketChangePercent: changePercent,
      regularMarketTime: Math.floor(new Date(`${row.Date}T${row.Time}Z`).getTime() / 1000),
      quoteSourceName: "Stooq live/delayed quote"
    };
  });
}

async function fetchHistoricalCloseQuotes(symbols) {
  const entries = await Promise.all(
    symbols.map(async (symbol) => {
      const chart = await fetchYahooChart(symbol, "6mo");
      const result = chart.result?.[0];
      const quote = result?.indicators?.quote?.[0];
      const timestamps = result?.timestamp || [];
      const close = quote?.close || [];
      const open = quote?.open || [];
      const high = quote?.high || [];
      const low = quote?.low || [];
      const volume = quote?.volume || [];

      let index = close.length - 1;
      while (index >= 0 && !Number.isFinite(close[index])) index -= 1;
      if (index < 0) return null;

      const recentVolume = volume.slice(Math.max(0, index - 20), index).filter((value) => Number.isFinite(value));
      const avgVolume20 = recentVolume.length
        ? recentVolume.reduce((sum, value) => sum + value, 0) / recentVolume.length
        : null;
      const previousClose = index > 0 ? close[index - 1] : null;
      const price = close[index];
      const changePercent = previousClose && price ? ((price - previousClose) / previousClose) * 100 : 0;

      return {
        symbol,
        shortName: symbol,
        regularMarketPrice: price,
        regularMarketOpen: open[index],
        regularMarketDayHigh: high[index],
        regularMarketDayLow: low[index],
        regularMarketVolume: volume[index],
        averageDailyVolume3Month: avgVolume20,
        regularMarketPreviousClose: previousClose,
        regularMarketChangePercent: changePercent,
        regularMarketTime: timestamps[index],
        quoteSourceName: "Yahoo Finance last trading day close"
      };
    })
  );

  return entries.filter(Boolean);
}

async function handleQuotes(req, res, url) {
  try {
    const symbols = cleanSymbols(url.searchParams.get("symbols"));
    const result = await fetchStooqQuotes(symbols);

    sendJson(res, 200, {
      source: result.some((quote) => quote.quoteSourceName?.includes("last trading day"))
        ? "Yahoo Finance last trading day close"
        : "Stooq quote endpoint",
      fetchedAt: new Date().toISOString(),
      symbols,
      quotes: result
    });
  } catch (error) {
    sendJson(res, 502, {
      error: "Unable to fetch quotes",
      message: error.message,
      fetchedAt: new Date().toISOString()
    });
  }
}

function yyyymmdd(date) {
  return date.toISOString().slice(0, 10).replace(/-/g, "");
}

async function fetchStooqChart(symbol) {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 150);
  const csv = await fetchText(
    `https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSymbol(symbol))}&d1=${yyyymmdd(
      start
    )}&d2=${yyyymmdd(end)}&i=d`
  );
  const rows = parseCsv(csv);

  return {
    result: [
      {
        timestamp: rows.map((row) => Math.floor(new Date(`${row.Date}T20:00:00Z`).getTime() / 1000)),
        indicators: {
          quote: [
            {
              close: rows.map((row) => toNumber(row.Close)),
              open: rows.map((row) => toNumber(row.Open)),
              high: rows.map((row) => toNumber(row.High)),
              low: rows.map((row) => toNumber(row.Low)),
              volume: rows.map((row) => toNumber(row.Volume))
            }
          ]
        }
      }
    ],
    error: null
  };
}

async function fetchYahooChart(symbol, range = "6mo") {
  const data = await fetchYahooJson(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${encodeURIComponent(range)}&interval=1d`
  );
  return data.chart;
}

async function handleChart(req, res, url) {
  try {
    const [symbol] = cleanSymbols(url.searchParams.get("symbol"));
    if (!symbol) {
      sendJson(res, 400, { error: "Missing symbol" });
      return;
    }

    sendJson(res, 200, {
      source: "Yahoo Finance daily chart endpoint",
      fetchedAt: new Date().toISOString(),
      symbol,
      chart: await fetchYahooChart(symbol, url.searchParams.get("range") || "6mo")
    });
  } catch (error) {
    sendJson(res, 502, {
      error: "Unable to fetch chart",
      message: error.message,
      fetchedAt: new Date().toISOString()
    });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      service: "tech-stock-radar",
      time: new Date().toISOString()
    });
    return;
  }

  if (url.pathname === "/api/quotes") {
    await handleQuotes(req, res, url);
    return;
  }

  if (url.pathname === "/api/chart") {
    await handleChart(req, res, url);
    return;
  }

  sendFile(res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`Tech Stock Radar running at http://localhost:${PORT}`);
});
