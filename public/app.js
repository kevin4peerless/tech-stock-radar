const DEFAULT_SYMBOLS = [
  "NVDA",
  "MSFT",
  "AAPL",
  "GOOGL",
  "META",
  "NFLX",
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

const SCREENSHOT_HOLDINGS = [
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

const CONFIRMED_COSTS = {
  MRVL: 10,
  NVDA: 10,
  AMD: 10
};

const KNOWN_PROFIT_PROFILES = {
  ALAB: 100
};

const HOLDINGS_VERSION_STORAGE_KEY = "techStockRadarHoldingsVersion";

const MODE_LABELS = {
  balanced: "均衡评分",
  momentum: "动量评分",
  value: "估值评分",
  risk: "风险评分"
};

function normalizeKnownHoldingCostsText(text) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      const parts = trimmed.split(/[\s,，]+/);
      const symbol = (parts[0] || "").toUpperCase().replace(/[^A-Z0-9.-]/g, "");
      if (!CONFIRMED_COSTS[symbol] || !Number.isFinite(Number(parts[1]))) return line;
      return `${symbol}, ${Number(parts[1])}, ${CONFIRMED_COSTS[symbol]}`;
    })
    .join("\n");
}

const state = {
  symbols: [...DEFAULT_SYMBOLS],
  quotes: [],
  timer: null,
  selectedSymbol: "NVDA",
  view: "table",
  holdings: [],
  externalRanges: {},
  patterns: {},
  patternLoading: false
};

const els = {
  symbolsInput: document.querySelector("#symbolsInput"),
  refreshRate: document.querySelector("#refreshRate"),
  focusMode: document.querySelector("#focusMode"),
  applySymbols: document.querySelector("#applySymbols"),
  deployGithub: document.querySelector("#deployGithub"),
  deployStatus: document.querySelector("#deployStatus"),
  refreshNow: document.querySelector("#refreshNow"),
  connectionState: document.querySelector("#connectionState"),
  marketClock: document.querySelector("#marketClock"),
  avgMove: document.querySelector("#avgMove"),
  advancers: document.querySelector("#advancers"),
  topSignal: document.querySelector("#topSignal"),
  lastUpdate: document.querySelector("#lastUpdate"),
  quoteRows: document.querySelector("#quoteRows"),
  cardView: document.querySelector("#cardView"),
  tableView: document.querySelector("#tableView"),
  rankedList: document.querySelector("#rankedList"),
  rankMode: document.querySelector("#rankMode"),
  strategySymbol: document.querySelector("#strategySymbol"),
  strategyOutput: document.querySelector("#strategyOutput"),
  priceChart: document.querySelector("#priceChart"),
  holdingsInput: document.querySelector("#holdingsInput"),
  saveHoldings: document.querySelector("#saveHoldings"),
  externalRangesInput: document.querySelector("#externalRangesInput"),
  saveExternalRanges: document.querySelector("#saveExternalRanges"),
  holdingsOutput: document.querySelector("#holdingsOutput")
};

function fmtNumber(value, digits = 2) {
  if (value === undefined || value === null || Number.isNaN(Number(value))) return "--";
  return Number(value).toLocaleString(undefined, {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits
  });
}

function fmtCompact(value) {
  if (value === undefined || value === null || Number.isNaN(Number(value))) return "--";
  return Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1
  }).format(value);
}

function fmtPrice(value) {
  return fmtNumber(value, 2);
}

function signedPct(value) {
  if (value === undefined || value === null || Number.isNaN(Number(value))) return "--";
  const sign = value > 0 ? "+" : "";
  return `${sign}${fmtNumber(value, 2)}%`;
}

function activeYahooPrice(q) {
  const marketState = String(q.marketState || "").toUpperCase();
  if (marketState.includes("PRE")) return q.preMarketPrice ?? q.regularMarketPrice ?? q.postMarketPrice;
  if (marketState.includes("POST")) return q.postMarketPrice ?? q.regularMarketPrice ?? q.preMarketPrice;
  return q.regularMarketPrice ?? q.postMarketPrice ?? q.preMarketPrice;
}

function normalizeQuote(q) {
  const price = activeYahooPrice(q);
  const dayChangePct = q.regularMarketChangePercent ?? 0;
  const pe = q.forwardPE ?? q.trailingPE ?? null;
  const beta = q.beta ?? 1;
  const volumeRatio =
    q.averageDailyVolume3Month && q.regularMarketVolume
      ? q.regularMarketVolume / q.averageDailyVolume3Month
      : 1;
  const marketCapScore = q.marketCap ? Math.min(20, Math.log10(q.marketCap) * 1.45) : 8;
  const momentumScore = Math.max(0, Math.min(30, 15 + dayChangePct * 2.6 + (volumeRatio - 1) * 8));
  const valuationScore = pe ? Math.max(0, Math.min(25, 25 - Math.max(0, pe - 24) * 0.55)) : 12;
  const qualityScore = marketCapScore + (q.epsForward || q.epsTrailingTwelveMonths ? 8 : 3);
  const riskPenalty = Math.max(0, (beta - 1.2) * 7);

  return {
    ...q,
    price,
    dayChangePct,
    pe,
    beta,
    volumeRatio,
    scoreParts: {
      momentum: momentumScore,
      valuation: valuationScore,
      quality: qualityScore,
      risk: Math.max(0, 20 - riskPenalty)
    }
  };
}

function scoreQuote(q, mode = "balanced") {
  const p = q.scoreParts;
  const weights = {
    balanced: [0.32, 0.24, 0.27, 0.17],
    momentum: [0.55, 0.13, 0.22, 0.1],
    value: [0.2, 0.45, 0.25, 0.1],
    risk: [0.2, 0.2, 0.25, 0.35]
  }[mode];
  return Math.round((p.momentum * weights[0] + p.valuation * weights[1] + p.quality * weights[2] + p.risk * weights[3]) * 3.5);
}

function scoreClass(score) {
  if (score >= 72) return "high";
  if (score >= 54) return "mid";
  return "low";
}

function setConnection(kind, text) {
  els.connectionState.className = `pill ${kind}`;
  els.connectionState.textContent = text;
}

function setDeployStatus(text, kind = "") {
  if (!els.deployStatus) return;
  els.deployStatus.textContent = text;
  els.deployStatus.className = `note deploy-status${kind ? ` ${kind}` : ""}`;
}

async function deployGithub() {
  if (!els.deployGithub) return;

  const commitMessage = window.prompt(
    "输入本次提交说明。直接点确定可使用默认说明。",
    `chore: local deploy ${new Date().toLocaleString()}`
  );

  if (commitMessage === null) {
    setDeployStatus("已取消推送。");
    return;
  }

  els.deployGithub.disabled = true;
  setDeployStatus("正在推送到 GitHub，请稍候...");

  try {
    const response = await fetch("/api/deploy-github", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({ commitMessage })
    });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.message || payload.error || "推送失败");
    }

    setDeployStatus(payload.output || "已推送到 GitHub，Render 将自动部署。", "success");
  } catch (error) {
    setDeployStatus(error.message || "推送失败。", "error");
  } finally {
    els.deployGithub.disabled = false;
  }
}

async function fetchQuotes() {
  setConnection("neutral", "刷新中");
  const query = encodeURIComponent(state.symbols.join(","));
  const response = await fetch(`/api/quotes?symbols=${query}`, { cache: "no-store" });
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.message || payload.error || "报价请求失败");
  }

  state.quotes = payload.quotes.map(normalizeQuote).filter((q) => q.price);
  if (!state.quotes.some((q) => q.symbol === state.selectedSymbol)) {
    state.selectedSymbol = state.quotes[0]?.symbol || state.selectedSymbol;
  }
  renderAll(payload.fetchedAt);
  setConnection("good", "实时");
}

function renderAll(fetchedAt) {
  const mode = els.focusMode.value;
  const ranked = [...state.quotes].sort((a, b) => scoreQuote(b, mode) - scoreQuote(a, mode));
  renderMetrics(ranked, fetchedAt);
  renderTable(ranked, mode);
  renderCards(ranked, mode);
  renderRanked(ranked, mode);
  renderStrategySelector(ranked);
  renderStrategy();
  renderHoldings();
  refreshBottomPatterns();
  fetchAndDrawChart(state.selectedSymbol);
}

function renderMetrics(ranked, fetchedAt) {
  const avg = ranked.reduce((sum, q) => sum + q.dayChangePct, 0) / Math.max(1, ranked.length);
  const advancers = ranked.filter((q) => q.dayChangePct > 0).length;
  els.avgMove.textContent = signedPct(avg);
  els.avgMove.className = avg >= 0 ? "up" : "down";
  els.advancers.textContent = `${advancers}/${ranked.length}`;
  els.topSignal.textContent = ranked[0]?.symbol || "--";
  els.lastUpdate.textContent = fetchedAt ? new Date(fetchedAt).toLocaleTimeString() : "--";
}

function renderTable(quotes, mode) {
  els.quoteRows.innerHTML = quotes
    .map((q) => {
      const score = scoreQuote(q, mode);
      const dayClass = q.dayChangePct >= 0 ? "up" : "down";
      return `
        <tr>
          <td><span class="symbol">${q.symbol}</span><span class="name">${q.shortName || q.longName || ""}</span></td>
          <td>$${fmtPrice(q.price)}</td>
          <td class="${dayClass}">${signedPct(q.dayChangePct)}</td>
          <td>${fmtCompact(q.regularMarketVolume)}</td>
          <td>${fmtCompact(q.marketCap)}</td>
          <td>${q.pe ? fmtNumber(q.pe, 1) : "--"}</td>
          <td><span class="score ${scoreClass(score)}">${score}</span></td>
        </tr>
      `;
    })
    .join("");
}

function renderCards(quotes, mode) {
  els.cardView.innerHTML = quotes
    .map((q) => {
      const score = scoreQuote(q, mode);
      const dayClass = q.dayChangePct >= 0 ? "up" : "down";
      return `
        <article class="quote-card">
          <div class="panel-head">
            <div><strong>${q.symbol}</strong><span class="name">${q.shortName || ""}</span></div>
            <span class="score ${scoreClass(score)}">${score}</span>
          </div>
          <div class="price">$${fmtPrice(q.price)}</div>
          <div class="${dayClass}">今日 ${signedPct(q.dayChangePct)}</div>
        </article>
      `;
    })
    .join("");
}

function renderRanked(quotes, mode) {
  els.rankMode.textContent = MODE_LABELS[mode] || "均衡评分";
  els.rankedList.innerHTML = quotes
    .slice(0, 6)
    .map((q, index) => {
      const score = scoreQuote(q, mode);
      const reasons = [
        q.dayChangePct > 1 ? "盘面偏强" : q.dayChangePct < -1 ? "盘面偏弱" : "盘面稳定",
        q.pe && q.pe < 35 ? "估值相对可接受" : q.pe ? "估值偏贵" : "估值数据有限",
        q.volumeRatio > 1.25 ? "成交活跃" : "成交正常"
      ].join("，");

      return `
        <div class="rank-item">
          <span class="rank-number">${index + 1}</span>
          <div><strong>${q.symbol}</strong><span class="name">${q.shortName || ""}</span></div>
          <span class="score ${scoreClass(score)}">${score}</span>
          <div class="why">${reasons}。这是筛选信号，仍需结合财报、新闻和基本面确认。</div>
        </div>
      `;
    })
    .join("");
}

function renderStrategySelector(quotes) {
  const current = els.strategySymbol.value || state.selectedSymbol;
  els.strategySymbol.innerHTML = quotes.map((q) => `<option value="${q.symbol}">${q.symbol}</option>`).join("");
  els.strategySymbol.value = quotes.some((q) => q.symbol === current) ? current : state.selectedSymbol;
}

function renderStrategy() {
  const q = state.quotes.find((item) => item.symbol === state.selectedSymbol) || state.quotes[0];
  if (!q) {
    els.strategyOutput.innerHTML = '<p class="note">等待报价数据。</p>';
    return;
  }

  const price = q.price;
  const dailyVol = Math.max(Math.abs(q.dayChangePct) / 100, 0.018);
  const buyZoneHigh = price * (1 - dailyVol * 0.7);
  const buyZoneLow = price * (1 - dailyVol * 1.8);
  const breakout = price * (1 + dailyVol * 1.25);
  const invalidation = price * (1 - dailyVol * 3.1);
  const trim = price * (1 + dailyVol * 3.4);

  els.strategyOutput.innerHTML = `
    <div class="strategy-row">
      <strong>分批买入区间</strong>
      <span>如果科技板块整体仍然健康，可关注 $${fmtPrice(buyZoneLow)} 到 $${fmtPrice(buyZoneHigh)}。</span>
    </div>
    <div class="strategy-row">
      <strong>动量触发</strong>
      <span>若放量站上 $${fmtPrice(breakout)}，说明短线买盘可能增强。</span>
    </div>
    <div class="strategy-row">
      <strong>风险线</strong>
      <span>跌破 $${fmtPrice(invalidation)} 或出现财报/新闻利空时，需要重新评估。</span>
    </div>
    <div class="strategy-row">
      <strong>减仓观察区</strong>
      <span>接近 $${fmtPrice(trim)} 时可复盘仓位和风险收益，不应视为保证目标价。</span>
    </div>
  `;
}

function parseHoldings() {
  return els.holdingsInput.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [symbol, shares, cost] = line.split(/[\s,，]+/);
      return {
        symbol: (symbol || "").toUpperCase().replace(/[^A-Z0-9.-]/g, ""),
        shares: Number(shares),
        cost: cost === undefined || cost === "" ? null : Number(cost)
      };
    })
    .filter((item) => item.symbol && Number.isFinite(item.shares) && (item.cost === null || Number.isFinite(item.cost)));
}

function parsePriceRange(value) {
  if (!value) return null;
  const match = String(value).match(/(-?\d+(?:\.\d+)?)\s*[-~至到]\s*(-?\d+(?:\.\d+)?)/);
  if (!match) {
    const single = Number(String(value).replace(/[^\d.-]/g, ""));
    return Number.isFinite(single) ? { low: single, high: single } : null;
  }
  const first = Number(match[1]);
  const second = Number(match[2]);
  if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
  return { low: Math.min(first, second), high: Math.max(first, second) };
}

function parseExternalRanges() {
  return Object.fromEntries(
    els.externalRangesInput.value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [symbolRaw, supportRaw, resistanceRaw, ...noteParts] = line.split(/[,，]/).map((part) => part.trim());
        const symbol = (symbolRaw || "").toUpperCase().replace(/[^A-Z0-9.-]/g, "");
        if (!symbol) return null;
        return [
          symbol,
          {
            support: parsePriceRange(supportRaw),
            resistance: parsePriceRange(resistanceRaw),
            note: noteParts.join("，")
          }
        ];
      })
      .filter(Boolean)
  );
}

function rangeStatus(price, range) {
  if (!price || !range) return null;
  if (price >= range.low && price <= range.high) return "inside";
  if (price < range.low) return "below";
  if ((range.low - price) / price <= 0.03) return "nearBelow";
  if ((price - range.high) / price <= 0.03) return "nearAbove";
  return "above";
}

function saveExternalRanges() {
  state.externalRanges = parseExternalRanges();
  localStorage.setItem("techStockRadarExternalRanges", els.externalRangesInput.value);
  if (!localStorage.getItem(HOLDINGS_VERSION_STORAGE_KEY)) localStorage.setItem(HOLDINGS_VERSION_STORAGE_KEY, "local");
  renderHoldings();
}

function saveHoldings() {
  els.holdingsInput.value = normalizeKnownHoldingCostsText(els.holdingsInput.value);
  state.holdings = parseHoldings();
  localStorage.setItem("techStockRadarHoldings", els.holdingsInput.value);
  if (!localStorage.getItem(HOLDINGS_VERSION_STORAGE_KEY)) localStorage.setItem(HOLDINGS_VERSION_STORAGE_KEY, "local");
  state.symbols = [...new Set([...state.symbols, ...state.holdings.map((item) => item.symbol)])];
  els.symbolsInput.value = state.symbols.join(", ");
  fetchQuotes().catch((error) => {
    setConnection("bad", "离线");
    console.error(error);
  });
}

function holdingTone(q, gainPct, score) {
  if (!q) return ["数据不足", "等待报价后再判断。"];
  if (gainPct > 25 && q.dayChangePct < -1) return ["保护利润", "已有较大浮盈且今天转弱，可考虑检查止盈或移动止损。"];
  if (gainPct < -12 && score < 52) return ["控制风险", "浮亏扩大且综合评分偏低，重点看是否跌破你的投资逻辑。"];
  if (score >= 72 && q.dayChangePct >= 0) return ["继续观察强势", "综合信号较好，可关注回踩承接，不必追高一次买满。"];
  if (q.dayChangePct < -2) return ["等待企稳", "今天波动偏弱，适合先看支撑位和成交量是否稳定。"];
  return ["中性持有观察", "当前信号不极端，重点跟踪财报、估值和板块方向。"];
}

function volumeStatus(q) {
  if (!q?.regularMarketVolume || !q?.averageDailyVolume3Month) {
    return {
      label: "量能待确认",
      className: "neutral",
      detail: `成交 ${fmtCompact(q?.regularMarketVolume)}，均量数据不足`
    };
  }

  const ratio = q.regularMarketVolume / q.averageDailyVolume3Month;
  if (ratio >= 1.35) {
    return {
      label: "明显放量",
      className: "hot",
      detail: `约为 20 日均量 ${fmtNumber(ratio, 1)} 倍`
    };
  }
  if (ratio <= 0.7) {
    return {
      label: "缩量",
      className: "cool",
      detail: `约为 20 日均量 ${fmtNumber(ratio, 1)} 倍`
    };
  }
  return {
    label: "量能正常",
    className: "neutral",
    detail: `约为 20 日均量 ${fmtNumber(ratio, 1)} 倍`
  };
}

function trendForecast(q, score, volume) {
  if (!q) return ["数据不足", "等待报价恢复后再判断。", "flat"];
  if (q.dayChangePct > 1.5 && volume.className === "hot") {
    return ["短线偏强", "价格上涨且放量，预计仍有冲高惯性，但接近减仓区时要看是否滞涨。", "up"];
  }
  if (q.dayChangePct > 0.5 && score >= 60) {
    return ["震荡偏强", "价格强于前收盘，评分不弱，预计以沿趋势震荡为主。", "up"];
  }
  if (q.dayChangePct < -1.5 && volume.className === "hot") {
    return ["短线承压", "下跌伴随放量，说明抛压更真实，预计先测试支撑或风险线。", "down"];
  }
  if (q.dayChangePct < -0.5) {
    return ["弱势整理", "价格偏弱但量能未必失控，预计先看支撑承接。", "down"];
  }
  return ["横盘观察", "涨跌幅不大，预计短线仍以区间震荡为主，等待放量方向。", "flat"];
}

function tradingPlan(q, weight, gainPct, hasCost) {
  if (!q) {
    return {
      label: "等待报价",
      detail: "当前没有拿到报价，先确认代码是否正确或数据源是否支持。",
      addZone: "--",
      riskLine: "--",
      trimZone: "--"
    };
  }

  const price = q.price;
  const intradayRange =
    q.regularMarketDayHigh && q.regularMarketDayLow && price
      ? (q.regularMarketDayHigh - q.regularMarketDayLow) / price
      : 0;
  const rawVolatility = Math.max(Math.abs(q.dayChangePct) / 100, intradayRange, 0.018);
  const volatility = Math.min(rawVolatility, 0.08);
  const addLow = price * (1 - volatility * 1.9);
  const addHigh = price * (1 - volatility * 0.8);
  const riskLine = price * (1 - volatility * 3.2);
  const takeProfit1 = price * (1 + volatility * 2.0);
  const takeProfit2 = price * (1 + volatility * 3.4);
  const hardStop = Math.max(price * 0.45, price * (1 - volatility * 4.2));

  let label = "观察";
  let detail = "等待更清晰的量价方向，优先避免单日追涨杀跌。";
  let trimReason = "接近上方阻力且出现滞涨、长上影或放量转跌时，才考虑减仓。";

  if (weight > 18) {
    label = "仓位偏重";
    detail = "这只股票占组合比例较高，先控制单票风险，反弹时可考虑降低集中度。";
    trimReason = "仓位偏高不是立刻卖出的理由；只有接近阻力位滞涨或跌破支撑时，才优先降低集中度。";
  } else if (q.dayChangePct <= -2.5) {
    label = "弱势防守";
    detail = "日内跌幅较大，先看是否守住风险线；没有企稳前不急于加仓。";
    trimReason = "若跌破风险线后无法快速收回，说明短线趋势转弱，减仓是为了控制回撤。";
  } else if (q.dayChangePct >= 2 && weight < 12) {
    label = "强势跟踪";
    detail = "短线买盘较强，若回踩不破加仓区上沿，可考虑小仓位分批观察。";
    trimReason = "强势股不急着卖；若冲到阻力位后量能缩小或放量转跌，可先锁定部分利润。";
  } else if (hasCost && gainPct > 20) {
    label = "浮盈管理";
    detail = "已有明显浮盈，重点看阻力位是否滞涨，以及是否需要分批兑现，而不是继续放大风险。";
    trimReason = "已有较大浮盈时，阻力位附近适合复盘仓位；只有滞涨或转弱才考虑分批兑现。";
  } else if (hasCost && gainPct < -10) {
    label = "复核逻辑";
    detail = "浮亏较大时先复核基本面和买入理由，跌破风险线应避免被动加码。";
    trimReason = "浮亏扩大时，减仓不是看价格低，而是看是否跌破原始买入逻辑和风险线。";
  }

  return {
    label,
    detail,
    addZone: `$${fmtPrice(addLow)} - $${fmtPrice(addHigh)}`,
    riskLine: `$${fmtPrice(riskLine)}`,
    stopLoss: `$${fmtPrice(hardStop)}`,
    takeProfit1: `$${fmtPrice(takeProfit1)}`,
    takeProfit2: `$${fmtPrice(takeProfit2)}`,
    trimReason
  };
}

function getMarketContext() {
  const marketSymbols = ["QQQ", "XLK", "SMH"];
  const marketQuotes = marketSymbols
    .map((symbol) => state.quotes.find((quote) => quote.symbol === symbol))
    .filter(Boolean);

  if (!marketQuotes.length) {
    return {
      label: "大盘数据不足",
      className: "neutral",
      score: 0,
      isStrong: false,
      isWeak: false,
      detail: "缺少 QQQ/XLK/SMH 数据，策略以个股趋势为主。"
    };
  }

  const avgMove = marketQuotes.reduce((sum, quote) => sum + quote.dayChangePct, 0) / marketQuotes.length;
  const advancers = marketQuotes.filter((quote) => quote.dayChangePct > 0).length;
  const strongVolume = marketQuotes.filter((quote) => quote.volumeRatio >= 1.1).length;
  const weakVolume = marketQuotes.filter((quote) => quote.volumeRatio >= 1.1 && quote.dayChangePct < 0).length;

  let score = 0;
  if (avgMove > 0.35) score += 2;
  if (avgMove > 1) score += 1;
  if (advancers >= 2) score += 2;
  if (strongVolume >= 2 && avgMove > 0) score += 1;
  if (avgMove < -0.5) score -= 2;
  if (advancers === 0) score -= 2;
  if (weakVolume >= 2) score -= 1;

  if (score >= 3) {
    return {
      label: "大盘偏强",
      className: "up",
      score,
      isStrong: true,
      isWeak: false,
      detail: `QQQ/XLK/SMH 平均涨跌 ${signedPct(avgMove)}，上涨 ${advancers}/${marketQuotes.length}。`
    };
  }
  if (score <= -2) {
    return {
      label: "大盘偏弱",
      className: "down",
      score,
      isStrong: false,
      isWeak: true,
      detail: `QQQ/XLK/SMH 平均涨跌 ${signedPct(avgMove)}，上涨 ${advancers}/${marketQuotes.length}。`
    };
  }
  return {
    label: "大盘震荡",
    className: "flat",
    score,
    isStrong: false,
    isWeak: false,
    detail: `QQQ/XLK/SMH 平均涨跌 ${signedPct(avgMove)}，上涨 ${advancers}/${marketQuotes.length}。`
  };
}

function avg(values) {
  const nums = values.filter((value) => Number.isFinite(value));
  return nums.length ? nums.reduce((sum, value) => sum + value, 0) / nums.length : null;
}

function supportResistance(close, high, low, volume, currentPrice) {
  const levels = [];
  const addLevel = (price, label, strength) => {
    if (Number.isFinite(price) && price > 0) {
      levels.push({ price, label, strength });
    }
  };

  addLevel(Math.max(...high.slice(-60, -1)), "60日前高", 3);
  addLevel(Math.max(...high.slice(-120, -1)), "120日前高", 4);
  addLevel(Math.min(...low.slice(-60, -1)), "60日支撑", 3);
  addLevel(Math.min(...low.slice(-120, -1)), "120日支撑", 4);

  if (close.length >= 20 && volume.length >= 20) {
    const recentClose = close.slice(-120);
    const recentVolume = volume.slice(-120);
    const min = Math.min(...recentClose);
    const max = Math.max(...recentClose);
    const step = (max - min) / 12 || 1;
    const buckets = Array.from({ length: 12 }, (_, index) => ({
      index,
      volume: 0,
      price: min + step * (index + 0.5)
    }));

    recentClose.forEach((price, index) => {
      const bucketIndex = Math.max(0, Math.min(11, Math.floor((price - min) / step)));
      buckets[bucketIndex].volume += recentVolume[index] || 0;
    });

    buckets
      .sort((a, b) => b.volume - a.volume)
      .slice(0, 2)
      .forEach((bucket, index) => addLevel(bucket.price, index === 0 ? "主要成交密集区" : "次级成交密集区", 2));
  }

  const grouped = [];
  levels
    .sort((a, b) => a.price - b.price)
    .forEach((level) => {
      const existing = grouped.find((item) => Math.abs(item.price - level.price) / currentPrice < 0.018);
      if (existing) {
        existing.price = (existing.price * existing.strength + level.price * level.strength) / (existing.strength + level.strength);
        existing.strength += level.strength;
        existing.label += ` / ${level.label}`;
      } else {
        grouped.push({ ...level });
      }
    });

  const supports = grouped
    .filter((level) => level.price < currentPrice)
    .sort((a, b) => b.price - a.price || b.strength - a.strength);
  const resistances = grouped
    .filter((level) => level.price > currentPrice)
    .sort((a, b) => a.price - b.price || b.strength - a.strength);

  return {
    support1: supports[0] || null,
    support2: supports[1] || null,
    resistance1: resistances[0] || null,
    resistance2: resistances[1] || null
  };
}

function analyzeBottomPattern(chart) {
  const result = chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  const close = quote?.close?.filter((value) => Number.isFinite(value)) || [];
  const open = quote?.open?.filter((value) => Number.isFinite(value)) || [];
  const high = quote?.high?.filter((value) => Number.isFinite(value)) || [];
  const low = quote?.low?.filter((value) => Number.isFinite(value)) || [];
  const volume = quote?.volume?.filter((value) => Number.isFinite(value)) || [];

  if (close.length < 8 || open.length < 8 || high.length < 8 || low.length < 8) {
    return {
      label: "止跌数据不足",
      className: "neutral",
      score: 0,
      reasons: ["日线数据不足，暂不判断止跌形态。"],
      action: "先等待更多 K 线确认。"
    };
  }

  const i = close.length - 1;
  const lastClose = close[i];
  const lastOpen = open[i];
  const lastHigh = high[i];
  const lastLow = low[i];
  const prevClose = close[i - 1];
  const prevLow = low[i - 1];
  const ma5 = avg(close.slice(-5));
  const ma10 = avg(close.slice(-10));
  const ma20 = avg(close.slice(-20));
  const ma60 = avg(close.slice(-60));
  const avgVol20 = avg(volume.slice(-21, -1));
  const volRatio = avgVol20 ? volume[i] / avgVol20 : null;
  const body = Math.abs(lastClose - lastOpen);
  const range = Math.max(lastHigh - lastLow, 0.01);
  const lowerShadow = Math.min(lastOpen, lastClose) - lastLow;
  const recentLows = low.slice(-6, -1);
  const lowestBeforeToday = Math.min(...recentLows);
  const recentHigh20 = Math.max(...high.slice(-21, -1));
  const recentHigh10 = Math.max(...high.slice(-11, -1));
  const levels = supportResistance(close, high, low, volume, lastClose);
  const distanceToHigh20 = recentHigh20 ? ((recentHigh20 - lastClose) / lastClose) * 100 : null;
  const distanceToHigh10 = recentHigh10 ? ((recentHigh10 - lastClose) / lastClose) * 100 : null;
  const threeDayWasDown = close[i - 3] > close[i - 2] && close[i - 2] > close[i - 1];

  const reasons = [];
  let score = 0;

  if (lastClose > prevClose) {
    score += 1;
    reasons.push("今日收盘/现价高于上一交易日，短线抛压有所缓和。");
  }
  if (lastLow >= prevLow || lastLow > lowestBeforeToday) {
    score += 1;
    reasons.push("低点没有继续明显下移，出现低点守住迹象。");
  }
  if (ma5 && lastClose >= ma5) {
    score += 1;
    reasons.push("价格收回 5 日均线，短线趋势开始修复。");
  }
  if (ma5 && ma10 && ma5 >= ma10 * 0.995) {
    score += 1;
    reasons.push("5 日均线接近或重新强于 10 日均线，均线压力减轻。");
  }
  if (lowerShadow / range >= 0.45 && body / range <= 0.45) {
    score += 1;
    reasons.push("K 线下影线较长，盘中下探后有资金承接。");
  }
  if (threeDayWasDown && lastClose > prevClose) {
    score += 1;
    reasons.push("连续回落后出现反弹，属于初步止跌信号。");
  }
  if (volRatio && volRatio >= 1.2 && lastClose > lastOpen) {
    score += 1;
    reasons.push(`上涨伴随放量，成交约为 20 日均量 ${fmtNumber(volRatio, 1)} 倍。`);
  } else if (volRatio && volRatio <= 0.75 && lastClose >= prevClose) {
    reasons.push(`反弹但仍偏缩量，成交约为 20 日均量 ${fmtNumber(volRatio, 1)} 倍，确认度一般。`);
  }

  if (!reasons.length) {
    reasons.push("仍未看到明确止跌结构，低点、均线或成交量还需要确认。");
  }

  if (score >= 5) {
    return {
      label: "较强止跌",
      className: "up",
      score,
      ma5,
      ma10,
      ma20,
      ma60,
      ...levels,
      resistance10: recentHigh10,
      resistance20: recentHigh20,
      distanceToHigh10,
      distanceToHigh20,
      reasons,
      action: `可观察是否守住 $${fmtPrice(Math.min(lastLow, prevLow))}，若放量突破 $${fmtPrice(lastHigh)}，止跌确认度提高。`
    };
  }
  if (score >= 3) {
    return {
      label: "初步止跌",
      className: "flat",
      score,
      ma5,
      ma10,
      ma20,
      ma60,
      ...levels,
      resistance10: recentHigh10,
      resistance20: recentHigh20,
      distanceToHigh10,
      distanceToHigh20,
      reasons,
      action: `先看 $${fmtPrice(lastLow)} 附近能否守住；若跌破，止跌形态失效。`
    };
  }
  return {
    label: "未确认止跌",
    className: "down",
    score,
    ma5,
    ma10,
    ma20,
    ma60,
    ...levels,
    resistance10: recentHigh10,
    resistance20: recentHigh20,
    distanceToHigh10,
    distanceToHigh20,
    reasons,
    action: `不急于加仓，等待收回 5 日均线或出现放量阳线后再评估。`
  };
}

async function refreshBottomPatterns() {
  if (state.patternLoading || !state.holdings.length) return;
  state.patternLoading = true;
  const symbols = state.holdings.map((item) => item.symbol);

  try {
    const entries = await Promise.all(
      symbols.map(async (symbol) => {
        try {
          const response = await fetch(`/api/chart?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" });
          const payload = await response.json();
          return [symbol, analyzeBottomPattern(payload.chart)];
        } catch {
          return [
            symbol,
            {
              label: "止跌数据不足",
              className: "neutral",
              score: 0,
              reasons: ["无法取得日线数据。"],
              action: "先以价格风险线为主。"
            }
          ];
        }
      })
    );
    state.patterns = Object.fromEntries(entries);
    renderHoldings();
  } finally {
    state.patternLoading = false;
  }
}

function buildTradeDecision({ q, hasCost, gainPct, weight, plan, volume, bottom, trendClass, market, external }) {
  if (!q) {
    return {
      type: "neutral",
      title: "等待报价",
      primary: "暂不交易",
      method: "报价恢复前不要执行买卖动作。",
      trigger: "确认数据源恢复，且价格、成交量、止跌形态同步更新后再判断。",
      avoid: "避免用过期价格做交易。"
    };
  }

  if (!hasCost) {
    return {
      type: "neutral",
      title: "成本待补充",
      primary: "先补成本，再决定卖出/补仓",
      method: "当前只能按仓位、趋势和量能做盯盘，不能准确判断盈利股还是亏损股。",
      trigger: `补充成本后，系统会按收益率自动切换为止盈、持有、补仓或止损策略。当前风险线 ${plan.riskLine}。`,
      avoid: "不建议在成本未知时做大额加仓或清仓决定。"
    };
  }

  const trendIsHealthy = trendClass === "up" || bottom.score >= 4;
  const ma20 = bottom.ma20;
  const ma60 = bottom.ma60;
  const resistance = bottom.resistance1;
  const nextResistance = bottom.resistance2;
  const support = bottom.support1;
  const nextSupport = bottom.support2;
  const externalResistanceStatus = rangeStatus(q.price, external?.resistance);
  const externalSupportStatus = rangeStatus(q.price, external?.support);
  const externalResistanceText = external?.resistance
    ? `$${fmtPrice(external.resistance.low)}-${fmtPrice(external.resistance.high)}`
    : null;
  const externalSupportText = external?.support
    ? `$${fmtPrice(external.support.low)}-${fmtPrice(external.support.high)}`
    : null;
  const nearResistance =
    (resistance && q.price >= resistance.price * 0.97 && q.price <= resistance.price * 1.02) ||
    externalResistanceStatus === "inside" ||
    externalResistanceStatus === "nearBelow";
  const brokeResistance =
    ((resistance && q.price > resistance.price * 1.01) || externalResistanceStatus === "above") &&
    volume.className === "hot";
  const stagnationAtResistance =
    nearResistance && (volume.className === "cool" || trendClass === "down" || q.dayChangePct < 0);
  const supportBroken = (support && q.price < support.price * 0.985) || externalSupportStatus === "below";
  const longTrendWeak = ma60 && q.price < ma60 && market.isWeak;
  const clearSellSignal =
    stagnationAtResistance ||
    supportBroken ||
    longTrendWeak ||
    (trendClass === "down" && market.isWeak) ||
    (volume.className === "hot" && q.dayChangePct < 0) ||
    q.price <= Number(plan.riskLine.replace(/[$,]/g, ""));

  if (gainPct >= 18) {
    const heavy = weight >= 15;
    const veryLargeProfit = gainPct >= 80;
    const belowMa20 = ma20 && q.price < ma20 * 0.985;
    const belowMa20Deep = ma20 && q.price < ma20 * 0.94;
    const belowMa60 = ma60 && q.price < ma60;
    const sharpDrop = q.dayChangePct <= -4;
    const ma60BreakConfirmed =
      belowMa60 &&
      (q.price < ma60 * 0.985 || sharpDrop || (trendClass === "down" && volume.className !== "cool"));
    const pressureAfterMa20Break =
      belowMa20 &&
      (market.isWeak || trendClass === "down" || sharpDrop || volume.className === "hot");
    const supportPriceText = externalSupportText || (support ? "$" + fmtPrice(support.price) : plan.riskLine);
    const reboundPressureText = ma20
      ? `$${fmtPrice(ma20)} 附近 MA20`
      : externalResistanceText || (resistance ? "$" + fmtPrice(resistance.price) : plan.takeProfit1);
    const longSupportText = ma60
      ? `$${fmtPrice(ma60)} 附近 MA60`
      : nextSupport
        ? "$" + fmtPrice(nextSupport.price)
        : plan.stopLoss;
    const nearSupport = support && q.price <= support.price * 1.04;
    const majorDamage = veryLargeProfit && (supportBroken || (belowMa20Deep && sharpDrop && nearSupport));
    const trendSoft =
      veryLargeProfit &&
      (pressureAfterMa20Break || (sharpDrop && volume.className === "hot") || (belowMa20 && q.dayChangePct < 0));

    if (market.isStrong && trendIsHealthy && !nearResistance && !supportBroken && !longTrendWeak) {
      return {
        type: "profit",
        title: "盈利股：趋势优先持有",
        primary: "继续持有，等待明确信号",
        method: `大盘偏强、个股趋势未破坏，且还没有到关键阻力位。即使盈利很多或仓位较重，也不因为“赚得多”就机械卖出。`,
        trigger: `先看上方阻力 ${externalResistanceText || (resistance ? "$" + fmtPrice(resistance.price) : plan.takeProfit1)}；只有接近阻力后缩量滞涨、长上影、放量转跌，或跌破支撑 ${supportPriceText}，才开始阶段卖出。`,
        avoid: "避免提前卖掉仍处在强趋势里的核心仓位。"
      };
    }

    if (market.isStrong && trendIsHealthy && brokeResistance) {
      return {
        type: "profit",
        title: "盈利股：突破阻力",
        primary: "继续持有，看下一阻力",
        method: `已放量突破阻力 ${externalResistanceText || (resistance ? "$" + fmtPrice(resistance.price) : "区域")}，说明买盘仍在推进，不急于止盈。`,
        trigger: `下一观察位是 ${nextResistance ? "$" + fmtPrice(nextResistance.price) : "更高阻力区"}；若跌回突破位下方，或在下一阻力位出现缩量滞涨/放量转跌，再考虑阶段卖出。`,
        avoid: "避免突破刚发生就机械卖出。"
      };
    }

    if (market.isStrong && trendIsHealthy && nearResistance && !stagnationAtResistance) {
      return {
        type: "profit",
        title: "盈利股：接近压力观察",
        primary: "继续持有，暂不主动卖",
        method: `价格接近阻力 ${externalResistanceText || (resistance ? "$" + fmtPrice(resistance.price) : plan.takeProfit1)}，但大盘和个股趋势仍健康，目前还不是止盈信号。`,
        trigger: `若在阻力位附近缩量滞涨、长上影或放量转跌，再卖 10%-15%；若放量突破，则继续看下一阻力。`,
        avoid: "避免在趋势仍向上时机械减仓。"
      };
    }

    if (veryLargeProfit && stagnationAtResistance) {
      return {
        type: "profit",
        title: "高盈利股：阻力位小幅止盈",
        primary: "卖 10%-15%",
        method: `已获利较多，并且价格靠近阻力 ${externalResistanceText || (resistance ? "$" + fmtPrice(resistance.price) : plan.takeProfit1)} 后出现滞涨。趋势尚未完全破坏，所以只锁定一小部分利润。`,
        trigger: `若放量突破阻力，暂停卖出继续持有；若跌破 ${supportPriceText}，再升级为卖 20%-30%。`,
        avoid: "避免一到阻力就全部卖掉，也避免阻力位明显走弱时完全不处理。"
      };
    }

    if (veryLargeProfit && ma60BreakConfirmed) {
      return {
        type: "profit",
        title: "高盈利股：中期趋势破坏",
        primary: "大幅降仓，只留核心仓",
        method: `价格跌破 ${longSupportText}，说明 60 日趋势支撑失守。对已翻倍盈利股，重点从进攻切换到保护利润。`,
        trigger: `可分批卖出 40%-60%，只保留愿意长期持有的核心仓；重新站回 ${longSupportText} 并放量修复前，不主动加回。`,
        avoid: "避免把大盈利仓位拖成被动防守。"
      };
    }

    if (majorDamage) {
      return {
        type: "profit",
        title: "高盈利股：先保护利润",
        primary: "先卖 20%-30%",
        method: `已获利较多，同时跌破/贴近关键支撑，或大跌后明显跌离 MA20。这里不是因为盈利多而卖，而是因为趋势和支撑已经给出风险信号。`,
        trigger: `若继续跌破 ${supportPriceText}，再卖 20%-30%；若反弹到 ${reboundPressureText} 站不上，也可以再减一笔。`,
        avoid: `避免利润股从大赚变成被动扛单；除非重新站回 ${reboundPressureText}，否则先把风险降下来。`
      };
    }

    if (trendSoft) {
      return {
        type: "profit",
        title: "高盈利股：分批止盈",
        primary: "先卖 10%-20%",
        method: `已有大幅盈利，并且出现跌破 MA20、单日急跌，或大盘/板块转弱。趋势没有坏到必须重砍，所以先小幅保护利润。`,
        trigger: `跌破 ${supportPriceText} 后升级为再卖 20%-30%；反弹到 ${reboundPressureText} 站不上，再卖 10%-20%；若回到其上方，则暂停卖出。`,
        avoid: `避免全部卖飞，也避免完全不动。中期只要没有跌破 ${longSupportText}，仍可保留核心仓。`
      };
    }

    return {
      type: "profit",
      title: "盈利股：以保护利润为主",
      primary: clearSellSignal || heavy ? "按价位分批处理" : "继续持有",
      method: heavy
        ? `仓位较重不等于立刻卖。若接近阻力 ${externalResistanceText || (resistance ? "$" + fmtPrice(resistance.price) : plan.takeProfit1)} 后滞涨，先卖 10%-15%；若跌破支撑 ${supportPriceText} 再处理第二笔。`
        : `趋势未破坏时继续持有；接近阻力先看是否放量突破，只有滞涨或跌破支撑才考虑阶段卖出。`,
      trigger:
        volume.className === "hot" && trendClass === "down"
          ? `若放量下跌且跌破 ${supportPriceText}，可从分批卖出升级为快速降仓。`
          : `只要大盘不弱、个股趋势不坏且没有在阻力位滞涨，不需要卖；跌破 ${plan.riskLine} 后把 ${plan.stopLoss} 当作硬风险线。`,
      avoid: "避免盈利股因为一天波动全部卖飞；也避免盈利变亏损。"
    };
  }

  if (gainPct >= 4) {
    return {
      type: "profit",
      title: "小幅盈利：持有观察",
      primary: "继续持有，看阻力反应",
      method: market.isStrong && trendIsHealthy
        ? `大盘和趋势仍健康，先继续持有；若放量突破阻力 ${externalResistanceText || (resistance ? "$" + fmtPrice(resistance.price) : plan.takeProfit1)}，继续看下一阻力。`
        : `先不急卖。若上涨到阻力 ${externalResistanceText || (resistance ? "$" + fmtPrice(resistance.price) : plan.takeProfit1)} 且缩量滞涨，可卖 10%-20%；若放量突破则继续持有。`,
      trigger: `跌回成本附近、跌破支撑 ${externalSupportText || (support ? "$" + fmtPrice(support.price) : plan.riskLine)}，或大盘转弱，说明利润垫变薄，需要减仓保护。`,
      avoid: "避免刚盈利就一次性卖出，也避免没有止盈计划。"
    };
  }

  if (gainPct > -4) {
    return {
      type: "neutral",
      title: "接近成本：等待方向",
      primary: "暂不主动加减仓",
      method: `区间内以观察为主。若回踩支撑 ${externalSupportText || (support ? "$" + fmtPrice(support.price) : plan.addZone)} 且止跌评分提高，可小仓试探；若跌破支撑，先减风险。`,
      trigger: `放量阳线从支撑位反弹才考虑加仓；放量阴线跌破 ${externalSupportText || (support ? "$" + fmtPrice(support.price) : plan.riskLine)} 则考虑止损或减仓。`,
      avoid: "避免在成本线附近频繁交易，把小波动做成大亏损。"
    };
  }

  if (gainPct > -12) {
    const bottomOk = bottom.score >= 3;
    return {
      type: "loss",
      title: "小幅亏损：只在止跌后补仓",
      primary: bottomOk ? "可小比例补仓观察" : "暂停补仓",
      method: bottomOk && !market.isWeak
        ? `止跌形态已有初步信号，且大盘不弱，可在 ${plan.addZone} 分 2-3 笔小额补，不一次补满。`
        : `止跌未确认前不补仓，先等收回均线或出现放量阳线。`,
      trigger: `若大盘转弱或跌破 ${plan.riskLine}，停止补仓；若继续跌破 ${plan.stopLoss}，应考虑止损或明显降仓。`,
      avoid: "避免越跌越买；补仓必须以止跌确认和仓位上限为前提。"
    };
  }

  return {
    type: "loss",
    title: "较大亏损：先控制回撤",
    primary: bottom.score >= 5 ? "只允许试探性修复" : "优先止损/降仓评估",
    method:
      bottom.score >= 5
        ? `若出现较强止跌，可只用小仓试探，确认站稳后再考虑第二笔。`
        : `亏损较大且止跌不足，先不要补仓；反弹到压力位可考虑降低仓位。`,
    trigger: `跌破 ${plan.riskLine} 后不能快速收回，考虑卖出 25%-50% 控制风险；跌破 ${plan.stopLoss} 视为硬止损区域。`,
    avoid: "避免用补仓掩盖错误判断；先保护本金和心态。"
  };
}

function renderHoldings() {
  if (!state.holdings.length) {
    els.holdingsOutput.innerHTML = '<p class="note">还没有持仓。可以输入例如：<br>NVDA, 10, 180<br>MSFT, 5, 410</p>';
    return;
  }

  const mode = els.focusMode.value;
  const market = getMarketContext();
  const enriched = state.holdings.map((holding) => {
    const q = state.quotes.find((quote) => quote.symbol === holding.symbol);
    const price = q?.price;
    return {
      ...holding,
      q,
      price,
      marketValue: price ? price * holding.shares : 0
    };
  });
  const totalValue = enriched.reduce((sum, item) => sum + item.marketValue, 0);
  let totalCost = 0;
  const actionStats = { profit: 0, neutral: 0, loss: 0 };

  const cards = enriched
    .map((holding) => {
      const { q, price, marketValue } = holding;
    const hasCost = Number.isFinite(holding.cost);
    const costValue = hasCost ? holding.cost * holding.shares : 0;
    const pnl = hasCost ? marketValue - costValue : null;
    const gainPct = hasCost && costValue ? (pnl / costValue) * 100 : 0;
    const knownGainPct = KNOWN_PROFIT_PROFILES[holding.symbol];
    const strategyHasCost = hasCost || Number.isFinite(knownGainPct);
    const strategyGainPct = hasCost ? gainPct : Number.isFinite(knownGainPct) ? knownGainPct : 0;
    const score = q ? scoreQuote(q, mode) : 0;
    const [title, message] = holdingTone(q, strategyGainPct, score);
    const weight = totalValue ? (marketValue / totalValue) * 100 : 0;
    const plan = tradingPlan(q, weight, strategyGainPct, strategyHasCost);
      const volume = volumeStatus(q);
      const [forecast, forecastText, trendClass] = trendForecast(q, score, volume);
      const external = state.externalRanges[holding.symbol];
      const bottom = state.patterns[holding.symbol] || {
        label: "止跌分析中",
        className: "neutral",
        score: 0,
        reasons: ["正在读取近一个月日线。"],
        action: "稍后自动更新。"
      };
    const decision = buildTradeDecision({
      q,
      hasCost: strategyHasCost,
      gainPct: strategyGainPct,
      weight,
      plan,
      volume,
      bottom,
      trendClass,
      market,
      external
    });
      actionStats[decision.type] += 1;
      const maText = [
        bottom.ma20 ? `MA20 $${fmtPrice(bottom.ma20)}` : null,
        bottom.ma60 ? `MA60 $${fmtPrice(bottom.ma60)}` : null
      ]
        .filter(Boolean)
        .join("<br>");
      const resistanceText = [
        bottom.resistance1 ? `${bottom.resistance1.label} $${fmtPrice(bottom.resistance1.price)}` : null,
        bottom.resistance2 ? `${bottom.resistance2.label} $${fmtPrice(bottom.resistance2.price)}` : null
      ]
        .filter(Boolean)
        .join("<br>");
      const supportText = [
        bottom.support1 ? `${bottom.support1.label} $${fmtPrice(bottom.support1.price)}` : null,
        bottom.support2 ? `${bottom.support2.label} $${fmtPrice(bottom.support2.price)}` : null
      ]
        .filter(Boolean)
        .join("<br>");
      const externalText = external
        ? [
            external.support ? `视野支撑 $${fmtPrice(external.support.low)}-${fmtPrice(external.support.high)}` : null,
            external.resistance ? `视野阻力 $${fmtPrice(external.resistance.low)}-${fmtPrice(external.resistance.high)}` : null,
            external.note || null
          ]
            .filter(Boolean)
            .join("<br>")
        : "";

      totalCost += costValue;

      const pnlClass = (pnl || 0) >= 0 ? "up" : "down";
      const primarySupport = external?.support
        ? `$${fmtPrice(external.support.low)}-${fmtPrice(external.support.high)}`
        : bottom.support1
          ? `$${fmtPrice(bottom.support1.price)}`
          : plan.riskLine;
      const primaryResistance = external?.resistance
        ? `$${fmtPrice(external.resistance.low)}-${fmtPrice(external.resistance.high)}`
        : bottom.resistance1
          ? `$${fmtPrice(bottom.resistance1.price)}`
          : plan.takeProfit1;
      const actionIcon = decision.type === "profit" ? "↗" : decision.type === "loss" ? "!" : "→";
      return `
        <article class="holding-card ${decision.type}">
          <div class="holding-overview">
            <div class="holding-title">
              <span class="trend-icon ${trendClass}" aria-hidden="true"></span>
              <div>
                <strong>${holding.symbol}</strong>
                <span class="name">${holding.shares} 股 · ${hasCost ? "成本 $" + fmtPrice(holding.cost) : Number.isFinite(knownGainPct) ? "已确认高浮盈，成本待补充" : "成本待补充"}</span>
              </div>
            </div>
            <div class="holding-price">
              <strong>${price ? "$" + fmtPrice(price) : "--"}</strong>
              <span class="${q && q.dayChangePct >= 0 ? "up" : "down"}">${q ? signedPct(q.dayChangePct) : "--"} 今日</span>
            </div>
          </div>
          <div class="action-banner ${decision.type}">
            <span class="action-icon" aria-hidden="true">${actionIcon}</span>
            <div class="action-copy">
              <span>今日策略 · ${decision.title}</span>
              <strong>${decision.primary}</strong>
              <p>${decision.method}</p>
              <small>${decision.trigger}</small>
            </div>
            <span class="pattern-status ${bottom.className}">${bottom.label}</span>
          </div>
          <div class="key-levels">
            <span class="support-level"><b>支撑</b><strong>${primarySupport}</strong></span>
            <span class="resistance-level"><b>阻力</b><strong>${primaryResistance}</strong></span>
            <span class="risk-level"><b>风险线</b><strong>${plan.riskLine}</strong></span>
          </div>
          <details class="holding-details">
            <summary>详细分析</summary>
            <div class="holding-numbers compact-numbers">
              <span>市值 <strong>${marketValue ? "$" + fmtCompact(marketValue) : "--"}</strong></span>
              <span>浮动盈亏 <strong class="${pnlClass}">${hasCost && marketValue ? "$" + fmtNumber(pnl, 2) : "补成本后计算"}</strong></span>
              <span>收益率 <strong class="${pnlClass}">${hasCost && marketValue ? signedPct(gainPct) : "--"}</strong></span>
              <span>仓位 <strong>${fmtNumber(weight, 1)}%</strong></span>
            </div>
            <div class="signal-strip">
              <span class="signal ${trendClass}"><strong>${forecast}</strong>${forecastText}</span>
              <span class="signal ${volume.className}"><strong>${volume.label}</strong>${volume.detail}</span>
              <span class="signal ${market.className}"><strong>${market.label}</strong>${market.detail}</span>
            </div>
            <div class="bottom-pattern ${bottom.className}">
              <div>
                <strong>${bottom.label}</strong>
                <span>止跌评分 ${bottom.score}/7</span>
              </div>
              <p>${bottom.reasons.slice(0, 3).join(" ")}</p>
              <em>${bottom.action}</em>
            </div>
            <div class="trade-decision ${decision.type}">
              <div class="decision-head">
                <strong>${decision.title}</strong>
                <span>${decision.primary}</span>
              </div>
              <div class="decision-grid">
                <span><b>执行方式</b>${decision.method}</span>
                <span><b>触发条件</b>${decision.trigger}</span>
                <span><b>不建议</b>${decision.avoid}</span>
              </div>
            </div>
            <div class="strategy-row">
              <strong>${title}</strong>
              <span>${message}</span>
            </div>
            <div class="watch-plan">
              <span><strong>${plan.label}</strong>${plan.detail}</span>
              <span>加仓观察：${plan.addZone}</span>
              <span>止损观察：${plan.riskLine}<br>硬止损：${plan.stopLoss}</span>
              <span>支撑位：${supportText || "--"}</span>
              <span>阻力位：${resistanceText || "--"}</span>
              <span>视野区间：${externalText || "未填写"}</span>
              <span>20/60均线参考：${maText || "--"}</span>
            </div>
            <div class="trim-reason">
              <strong>减仓原因</strong>
              <span>${plan.trimReason}</span>
            </div>
          </details>
        </article>
      `;
    })
    .join("");

  const totalPnl = totalCost ? totalValue - totalCost : null;
  const totalPct = totalCost ? (totalPnl / totalCost) * 100 : 0;
  const allocationColors = ["#1f6feb", "#14825c", "#d38a13", "#c64040", "#7657c7", "#2489a8", "#7b8b4b", "#b45c8e", "#52606d", "#9b6a3f"];
  const allocations = enriched
    .filter((item) => item.marketValue > 0)
    .map((item) => ({
      symbol: item.symbol,
      value: item.marketValue,
      weight: totalValue ? (item.marketValue / totalValue) * 100 : 0
    }))
    .sort((a, b) => b.weight - a.weight);
  let allocationCursor = 0;
  const donutStops = allocations
    .map((item, index) => {
      const start = allocationCursor;
      allocationCursor += item.weight;
      return `${allocationColors[index % allocationColors.length]} ${fmtNumber(start, 2)}% ${fmtNumber(allocationCursor, 2)}%`;
    })
    .join(", ");
  const allocationLegend = allocations
    .slice(0, 6)
    .map(
      (item, index) => `
        <span class="allocation-legend-item">
          <i style="background:${allocationColors[index % allocationColors.length]}"></i>
          <b>${item.symbol}</b>
          <em>${fmtNumber(item.weight, 1)}%</em>
        </span>`
    )
    .join("");
  const maxAllocationWeight = allocations[0]?.weight || 1;
  const allocationBars = allocations
    .map(
      (item, index) => `
        <div class="allocation-row">
          <span>${item.symbol}</span>
          <div><i style="width:${Math.max(3, (item.weight / maxAllocationWeight) * 100)}%;background:${allocationColors[index % allocationColors.length]}"></i></div>
          <strong>${fmtNumber(item.weight, 1)}%</strong>
        </div>`
    )
    .join("");
  const actionTotal = Math.max(1, actionStats.profit + actionStats.neutral + actionStats.loss);
  els.holdingsOutput.innerHTML = `
    <section class="portfolio-dashboard">
      <div class="portfolio-kpis">
        <span class="portfolio-kpi value"><b>组合市值</b><strong>$${fmtNumber(totalValue, 2)}</strong><em>${allocations.length} 只持仓</em></span>
        <span class="portfolio-kpi ${totalPnl >= 0 ? "gain" : "loss"}"><b>组合盈亏</b><strong>${totalCost ? "$" + fmtNumber(totalPnl, 2) : "--"}</strong><em>${totalCost ? signedPct(totalPct) : "成本待补充"}</em></span>
        <span class="portfolio-kpi market ${market.className}"><b>市场环境</b><strong>${market.label}</strong><em>${market.detail}</em></span>
      </div>
      <div class="portfolio-charts">
        <div class="chart-box allocation-donut-box">
          <div class="chart-heading"><strong>仓位分布</strong><span>识别集中度</span></div>
          <div class="donut-layout">
            <div class="allocation-donut" style="background:conic-gradient(${donutStops || "#d9e0e7 0 100%"})">
              <div><strong>${allocations[0] ? fmtNumber(allocations[0].weight, 1) + "%" : "--"}</strong><span>最大单票</span></div>
            </div>
            <div class="allocation-legend">${allocationLegend}</div>
          </div>
        </div>
        <div class="chart-box allocation-bars-box">
          <div class="chart-heading"><strong>持仓权重</strong><span>按市值排序</span></div>
          <div class="allocation-bars">${allocationBars}</div>
        </div>
        <div class="chart-box action-chart-box">
          <div class="chart-heading"><strong>今日策略分布</strong><span>${actionStats.loss ? actionStats.loss + " 只需重点关注" : "暂无高风险提示"}</span></div>
          <div class="action-stack" aria-label="策略分布">
            <i class="hold" style="width:${(actionStats.profit / actionTotal) * 100}%"></i>
            <i class="watch" style="width:${(actionStats.neutral / actionTotal) * 100}%"></i>
            <i class="risk" style="width:${(actionStats.loss / actionTotal) * 100}%"></i>
          </div>
          <div class="action-counts">
            <span class="hold"><i></i><b>${actionStats.profit}</b> 持有/盈利管理</span>
            <span class="watch"><i></i><b>${actionStats.neutral}</b> 观察</span>
            <span class="risk"><i></i><b>${actionStats.loss}</b> 风险处理</span>
          </div>
        </div>
      </div>
    </section>
    <div class="holding-section-title"><strong>个股操作卡</strong><span>颜色代表当前策略状态，点击“详细分析”查看依据</span></div>
    ${cards}
  `;
}

async function fetchAndDrawChart(symbol) {
  try {
    const response = await fetch(`/api/chart?symbol=${encodeURIComponent(symbol)}&range=5d&interval=15m`, {
      cache: "no-store"
    });
    const payload = await response.json();
    const result = payload.chart?.result?.[0];
    const prices = result?.indicators?.quote?.[0]?.close?.filter((value) => value !== null) || [];
    drawChart(prices.slice(-120));
  } catch {
    drawChart([]);
  }
}

function drawChart(prices) {
  const canvas = els.priceChart;
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#fbfcfd";
  ctx.fillRect(0, 0, width, height);

  if (prices.length < 2) {
    ctx.fillStyle = "#657280";
    ctx.font = "14px system-ui";
    ctx.fillText("图表数据暂不可用", 24, 42);
    return;
  }

  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const pad = 24;
  const range = max - min || 1;
  ctx.strokeStyle = "#d9e0e7";
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i += 1) {
    const y = pad + ((height - pad * 2) / 3) * i;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
  }

  ctx.strokeStyle = prices.at(-1) >= prices[0] ? "#14825c" : "#c64040";
  ctx.lineWidth = 3;
  ctx.beginPath();
  prices.forEach((price, index) => {
    const x = pad + (index / (prices.length - 1)) * (width - pad * 2);
    const y = height - pad - ((price - min) / range) * (height - pad * 2);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.fillStyle = "#17202a";
  ctx.font = "12px system-ui";
  ctx.fillText(`近期区间：$${fmtPrice(min)} - $${fmtPrice(max)}`, pad, height - 8);
}

function parseSymbols() {
  const symbols = els.symbolsInput.value
    .split(/[\s,]+/)
    .map((s) => s.trim().toUpperCase().replace(/[^A-Z0-9.-]/g, ""))
    .filter(Boolean);
  return [...new Set(symbols)].slice(0, 40);
}

function scheduleRefresh() {
  if (state.timer) clearInterval(state.timer);
  state.timer = setInterval(() => {
    fetchQuotes().catch((error) => {
      setConnection("bad", "离线");
      console.error(error);
    });
  }, Number(els.refreshRate.value));
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((item) => item.classList.remove("active"));
    tab.classList.add("active");
    state.view = tab.dataset.view;
    els.tableView.classList.toggle("hidden", state.view !== "table");
    els.cardView.classList.toggle("hidden", state.view !== "cards");
  });
});

els.applySymbols.addEventListener("click", () => {
  state.symbols = parseSymbols();
  fetchQuotes().catch((error) => {
    setConnection("bad", "离线");
    console.error(error);
  });
});

els.refreshNow.addEventListener("click", () => {
  fetchQuotes().catch((error) => {
    setConnection("bad", "离线");
    console.error(error);
  });
});

els.refreshRate.addEventListener("change", scheduleRefresh);
els.focusMode.addEventListener("change", () => renderAll(new Date().toISOString()));
els.deployGithub?.addEventListener("click", deployGithub);
els.strategySymbol.addEventListener("change", () => {
  state.selectedSymbol = els.strategySymbol.value;
  renderStrategy();
  fetchAndDrawChart(state.selectedSymbol);
});
els.saveHoldings.addEventListener("click", saveHoldings);
els.saveExternalRanges.addEventListener("click", saveExternalRanges);

setInterval(() => {
  els.marketClock.textContent = new Date().toLocaleTimeString();
}, 1000);

els.holdingsInput.value = normalizeKnownHoldingCostsText(
  localStorage.getItem("techStockRadarHoldings") || SCREENSHOT_HOLDINGS.join("\n")
);
localStorage.setItem("techStockRadarHoldings", els.holdingsInput.value);
els.externalRangesInput.value =
  localStorage.getItem("techStockRadarExternalRanges") ||
  [
    "NVDA, 198-205, 218-225, 示例：把视野环球财经视频中的区间替换到这里",
    "MSFT, 414-420, 428-438, 示例",
    "META, 582-600, 624-640, 示例"
  ].join("\n");
state.holdings = parseHoldings();
state.externalRanges = parseExternalRanges();
state.symbols = [...new Set([...state.symbols, ...state.holdings.map((item) => item.symbol)])];
els.symbolsInput.value = state.symbols.join(", ");
scheduleRefresh();
fetchQuotes().catch((error) => {
  setConnection("bad", "离线");
  console.error(error);
});
