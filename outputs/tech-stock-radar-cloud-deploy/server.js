const http = require("http");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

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

const HOLDINGS_VERSION = "2026-07-23";
const DEFAULT_HOLDINGS = [
  "META, 145, 607.814",
  "MSFT, 184, 401.378",
  "MRVL, 247, 10",
  "ALAB, 175",
  "NVDA, 252, 10",
  "AMD, 90, 10",
  "ISRG, 168, 398.839238",
  "NFLX, 166, 67",
  "FTNT, 146, 77.50",
  "GOOG, 40, 72.965",
  "TSLA, 30"
];

const DEFAULT_EXTERNAL_RANGES = [
  "NVDA, 198-205, 218-225, 绀轰緥锛氭妸瑙嗛噹鐜悆璐㈢粡瑙嗛涓殑鍖洪棿鏇挎崲鍒拌繖閲?",
  "MSFT, 414-420, 428-438, 绀轰緥",
  "META, 582-600, 624-640, 绀轰緥"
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

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error("Request body too large"));
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function isLoopbackAddress(address) {
  const normalized = String(address || "").replace(/^::ffff:/, "");
  return normalized === "127.0.0.1" || normalized === "::1" || normalized === "1";
}

function isLocalDeployRequest(req) {
  const host = String(req.headers.host || "").toLowerCase();
  const hostname = host.split(":")[0];
  return (
    isLoopbackAddress(req.socket?.remoteAddress) &&
    ["localhost", "127.0.0.1", "::1"].includes(hostname)
  );
}

function runDeployGithub(commitMessage) {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(__dirname, "deploy-github.ps1");
    const powershellExe = process.platform === "win32"
      ? "powershell.exe"
      : "pwsh";
    const args = [
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      scriptPath,
      "-NonInteractive"
    ];

    if (commitMessage) {
      args.push("-Message", commitMessage);
    }

    execFile(
      powershellExe,
      args,
      {
        cwd: __dirname,
        windowsHide: true,
        timeout: 10 * 60 * 1000,
        maxBuffer: 1024 * 1024
      },
      (error, stdout, stderr) => {
        const output = [stdout, stderr].filter(Boolean).join("\n").trim();
        if (error) {
          reject(new Error(output || error.message));
          return;
        }
        resolve(output || "GitHub push completed.");
      }
    );
  });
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

function normalizeMarketState(value) {
  return String(value || "").toUpperCase();
}

function isPreMarketState(value) {
  return normalizeMarketState(value).includes("PRE");
}

function isPostMarketState(value) {
  return normalizeMarketState(value).includes("POST");
}

function pickYahooLivePrice(quote) {
  if (isPreMarketState(quote.marketState)) {
    return toNumber(quote.preMarketPrice) ?? toNumber(quote.regularMarketPrice);
  }

  if (isPostMarketState(quote.marketState)) {
    return toNumber(quote.postMarketPrice) ?? toNumber(quote.regularMarketPrice);
  }

  return toNumber(quote.regularMarketPrice) ?? toNumber(quote.postMarketPrice) ?? toNumber(quote.preMarketPrice);
}

function pickYahooChangePercent(quote) {
  const previousClose = toNumber(quote.regularMarketPreviousClose);
  const activePrice = pickYahooLivePrice(quote);

  if (activePrice && previousClose) {
    return ((activePrice - previousClose) / previousClose) * 100;
  }

  if (isPreMarketState(quote.marketState)) {
    return toNumber(quote.preMarketChangePercent) ?? toNumber(quote.regularMarketChangePercent);
  }

  if (isPostMarketState(quote.marketState)) {
    return toNumber(quote.postMarketChangePercent) ?? toNumber(quote.regularMarketChangePercent);
  }

  return toNumber(quote.regularMarketChangePercent) ?? toNumber(quote.postMarketChangePercent) ?? toNumber(quote.preMarketChangePercent);
}

function pickYahooTime(quote) {
  if (isPreMarketState(quote.marketState)) {
    return toNumber(quote.preMarketTime) ?? toNumber(quote.regularMarketTime);
  }

  if (isPostMarketState(quote.marketState)) {
    return toNumber(quote.postMarketTime) ?? toNumber(quote.regularMarketTime);
  }

  return toNumber(quote.regularMarketTime) ?? toNumber(quote.postMarketTime) ?? toNumber(quote.preMarketTime);
}

function pickYahooSourceLabel(quote) {
  if (isPreMarketState(quote.marketState) && toNumber(quote.preMarketPrice)) return "Yahoo Finance premarket quote";
  if (isPostMarketState(quote.marketState) && toNumber(quote.postMarketPrice)) return "Yahoo Finance postmarket quote";
  if (toNumber(quote.regularMarketPrice)) return "Yahoo Finance regular market quote";
  if (toNumber(quote.postMarketPrice)) return "Yahoo Finance postmarket quote";
  if (toNumber(quote.preMarketPrice)) return "Yahoo Finance premarket quote";
  return "Yahoo Finance quote";
}

async function fetchYahooQuoteResponse(symbols) {
  const data = await fetchYahooJson(
    `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(","))}`
  );
  return data.quoteResponse?.result || [];
}

async function fetchYahooQuotes(symbols) {
  const quotes = await fetchYahooQuoteResponse(symbols);
  const bySymbol = new Map(
    quotes.map((quote) => [
      String(quote.symbol || "").toUpperCase(),
      {
        symbol: String(quote.symbol || "").toUpperCase(),
        shortName: quote.shortName || quote.longName || String(quote.symbol || "").toUpperCase(),
        longName: quote.longName || quote.shortName || null,
        regularMarketPrice: toNumber(quote.regularMarketPrice),
        regularMarketOpen: toNumber(quote.regularMarketOpen),
        regularMarketDayHigh: toNumber(quote.regularMarketDayHigh),
        regularMarketDayLow: toNumber(quote.regularMarketDayLow),
        regularMarketVolume: toNumber(quote.regularMarketVolume),
        averageDailyVolume3Month: toNumber(quote.averageDailyVolume3Month),
        regularMarketPreviousClose: toNumber(quote.regularMarketPreviousClose),
        regularMarketChangePercent: pickYahooChangePercent(quote),
        regularMarketTime: pickYahooTime(quote),
        preMarketPrice: toNumber(quote.preMarketPrice),
        preMarketChangePercent: toNumber(quote.preMarketChangePercent),
        preMarketTime: toNumber(quote.preMarketTime),
        postMarketPrice: toNumber(quote.postMarketPrice),
        postMarketChangePercent: toNumber(quote.postMarketChangePercent),
        postMarketTime: toNumber(quote.postMarketTime),
        marketState: quote.marketState || null,
        quoteSourceName: pickYahooSourceLabel(quote)
      }
    ])
  );

  return symbols
    .map((symbol) => bySymbol.get(symbol))
    .filter((quote) => quote && pickYahooLivePrice(quote));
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
    let result = [];

    try {
      result = await fetchYahooQuotes(symbols);
    } catch {
      result = [];
    }

    if (!result.length) {
      result = await fetchStooqQuotes(symbols);
    }

    const source = result.some((quote) => quote.quoteSourceName?.includes("premarket"))
      ? "Yahoo Finance premarket quote"
      : result.some((quote) => quote.quoteSourceName?.includes("postmarket"))
        ? "Yahoo Finance postmarket quote"
        : result.some((quote) => quote.quoteSourceName?.includes("regular market"))
          ? "Yahoo Finance regular market quote"
          : result.some((quote) => quote.quoteSourceName?.includes("last trading day"))
            ? "Yahoo Finance last trading day close"
            : "Stooq quote endpoint";

    sendJson(res, 200, {
      source,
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

async function handleDeployGithub(req, res) {
  if (!isLocalDeployRequest(req)) {
    sendJson(res, 403, {
      error: "Local deployment only",
      message: "This action is only available from localhost."
    });
    return;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, {
      error: "Method not allowed",
      message: "Use POST for /api/deploy-github."
    });
    return;
  }

  try {
    const rawBody = await readRequestBody(req);
    const payload = rawBody ? JSON.parse(rawBody) : {};
    const commitMessage = typeof payload.commitMessage === "string" ? payload.commitMessage.trim() : "";
    const output = await runDeployGithub(commitMessage);
    sendJson(res, 200, {
      ok: true,
      message: "GitHub push completed.",
      output
    });
  } catch (error) {
    sendJson(res, 500, {
      error: "Deploy failed",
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

  if (url.pathname === "/api/config") {
    sendJson(res, 200, {
      holdingsVersion: HOLDINGS_VERSION,
      holdings: DEFAULT_HOLDINGS,
      externalRanges: DEFAULT_EXTERNAL_RANGES,
      symbols: [...new Set([...DEFAULT_SYMBOLS, ...DEFAULT_HOLDINGS.map((line) => String(line).split(",")[0].trim().toUpperCase())])]
    });
    return;
  }

  if (url.pathname === "/api/deploy-github") {
    await handleDeployGithub(req, res);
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
