# 美股科技股雷达

本地美股科技股仪表盘，用于查看实时/延迟报价、候选股评分、买入策略情景，以及你的持仓盈亏和个股分析。

## Run

```powershell
& 'C:\Users\Model\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' server.js
```

Or double-click:

```text
start-dashboard.cmd
```

Then open:

```text
http://localhost:4173
```

## What It Shows

- 可配置科技股观察列表，支持表格和卡片视图。
- 平均涨跌、上涨数量、最强信号和更新时间。
- 根据动量、估值代理、质量代理和风险权重生成候选股评分。
- 买入策略情景：分批买入区间、动量触发、风险线、减仓观察区。
- 我的持仓分析：输入股票、股数、成本价后，自动计算市值、浮动盈亏、收益率和每只股票的观察建议。
- 同一公开数据源提供近期日线图。

## Holdings Format

在“我的持仓分析”里每行输入一只股票：

```text
NVDA, 10, 180
MSFT, 5, 410
AAPL, 8, 300
```

格式是：

```text
股票代码, 股数, 成本价
```

## Data Notes

The app now tries Yahoo Finance's public quote endpoint first so it can surface `preMarketPrice`, `postMarketPrice`, and `regularMarketPrice` when available. If Yahoo quote data is unavailable, it falls back to Stooq public quotes and then Yahoo Finance last-trading-day chart data. Public quote sources may still be delayed and are not a replacement for exchange-direct or broker data. The ranking and entry levels are educational screening heuristics, not personalized financial advice.

## Cloud Deploy

Recommended option: Render.

1. Push this folder to a GitHub repository.
2. Open Render and choose **New Web Service**.
3. Connect the GitHub repository.
4. Use these settings:
   - Runtime: Node
   - Build command: leave empty
   - Start command: `npm start`
   - Health check path: `/api/health`
5. Deploy.

After deployment, Render will provide a URL like:

```text
https://tech-stock-radar.onrender.com
```

Use that URL on your phone. Unlike `localhost`, the cloud URL does not require your computer to stay on.

Notes:

- The app stores your holdings in the browser's local storage, so enter/save holdings once on each device.
- Public quote sources may delay or occasionally fail; the server falls back to recent Yahoo Finance chart data when the live quote source is unavailable.
- Gmail report automation is separate from the dashboard URL.

## GitHub Push Helper

This project includes a one-click helper for the GitHub -> Render flow:

- Double-click `deploy-github.cmd`, or run `powershell -ExecutionPolicy Bypass -File .\deploy-github.ps1`
- The script will:
  - find `git.exe`
  - show the current changed files
  - ask for a commit message
  - run `git add -A`
  - run `git commit`
  - run `git push origin <current-branch>`

Once the push succeeds, Render can auto-deploy from the connected GitHub branch.
