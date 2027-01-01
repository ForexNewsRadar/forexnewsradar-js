# forexnewsradar

[![npm version](https://img.shields.io/npm/v/forexnewsradar?color=0369A1&label=npm)](https://www.npmjs.com/package/forexnewsradar)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-047857)](https://www.npmjs.com/package/forexnewsradar)
[![License: MIT](https://img.shields.io/badge/license-MIT-1E293B)](https://github.com/ForexNewsRadar/forexnewsradar-js/blob/main/LICENSE)
[![IsAgentReady #1](https://img.shields.io/badge/IsAgentReady-100%2F100_%231_Global-047857)](https://isagentready.com)
[![Cloudflare Agent-Ready](https://img.shields.io/badge/Cloudflare_Agent--Ready-100%2F100_Level_5-0369A1)](https://isitagentready.com)
[![Uptime Status](https://img.shields.io/badge/status-live_uptime-047857)](https://status.forexnewsradar.com)

**Zero-dependency TypeScript, Bun, Node.js (`>=18`), Deno, and Cloudflare Workers SDK, non-TTY JSON CLI, and native AI agent tool pack for [ForexNewsRadar](https://forexnewsradar.com).**

Works natively with **Google Gemini**, **OpenAI ChatGPT / Codex / Agents SDK**, **Anthropic Claude**, **DeepSeek**, **Alibaba Qwen**, **xAI Grok**, **Vercel AI SDK**, **LangGraph**, **Hyperliquid HIP-3**, and custom algorithmic execution bots.

## Why You Cannot DIY This with a Calendar Scraper or LLM Prompt

Standard economic calendars and web-search agents fail in live FX and Gold execution for four mechanical reasons you cannot reconstruct from HTML scraping:

1. **Unrevised First-Print Telemetry (`Actual · Forecast · Prev`):** ForexNewsRadar captures live first-print macro numbers as released (never retroactively revised, with honest `forecast: null` when consensus is absent) and computes a bounded diagnostic surprise score (`surprise_z`, `±5σ`).
2. **Post-Print Stabilization (`~15-30s`) + Directional Macro Drift (`BUY / SELL`):** Per-pair Gradient-Boosted Decision Tree models deliberately wait out the `~15-30s` HFT liquidity vacuum after the print, then score cross-market price/volatility response into actionable `BUY` / `SELL` macro drift verdicts (`15-60m+` horizon, decaying cleanly to `SETTLED` after 4 hours) — never calendar headlines.
3. **4 Automated Post-Release `VETO` Shields + `T-5m` Prop-Firm Protection:** Deterministically blocks new entries during **`Whipsaw`** (two-sided stop-hunting sweeps), **`Collision`** (overlapping catalysts like simultaneous 13:30 UTC US & Canada jobs), **`Foreign Noise`** (USD shocks bleeding into non-USD crosses like `EUR/JPY`, `EUR/CHF`, `EUR/AUD`, `GBP/AUD`), **`Toxic Window`** (Friday 16:00–17:00 NY pre-close liquidity collapse), plus strict prop-firm `T-5m` `PRE_NEWS` and `5m` post-release windows.
4. **Cryptographically Verifiable & Offline-Auditable:** Every verdict is backed by an Ed25519 JWKS (`/.well-known/jwks.json`), RFC 9421 response signatures, short-TTL Ed25519 Pre-Trade Clearance JWTs (`GET /api/v1/clearance/:symbol`) for unbypassable Cedar/OPA firewalls, and a 19-scenario deterministic replay sandbox (`GET /api/v1/replay/*`) you can test before risking capital.

- **Keyless Live `EUR/USD`:** Works immediately with zero account and zero API key (`120 req/min` REST with `ETag`/`304`, `30 req/min` MCP).
- **Gold (`XAU/USD` / `xyz:GOLD`), Silver (`XAG/USD` / `xyz:SILVER`), and All 18 Pairs (`240 req/min`):** Claim a 7-day full 18-pair free trial (verified email only, no card, auto-expires) at [forexnewsradar.com/trial](https://forexnewsradar.com/trial), or activate a fixed-term pass (`$9/30d` single pair · `$29/30d` all 18 pairs, zero auto-renewal).

## Install & Instant `doctor` Smoke Check

```bash
# Node.js / npm
npm install forexnewsradar

# Bun
bun add forexnewsradar

# Deno (npm specifier)
deno add npm:forexnewsradar

# 1-command health check: live EURUSD gate + XAUUSD CPI Whipsaw Replay (t=25) + Ed25519 JWKS
npx forexnewsradar doctor
bunx forexnewsradar batch EURUSD,XAUUSD,xyz:GOLD
bunx forexnewsradar replay xauusd-us-cpi-whipsaw --t 25
```

When piped or executed by a coding agent (non-TTY stdout), the CLI automatically emits structured JSON with fail-closed exit codes:

- `0` — healthy / safe to trade
- `2` — blocked (`VETO`, `PRE_NEWS`, prop-firm window, stale heartbeat, or locked Pro pair with `/trial` handoff)
- `1` — error (invalid/expired key, rate limit, replay invariant mismatch, or network failure)

## Quickstart (TypeScript / Bun / Node.js)

```ts
import {
  ForexNewsRadarClient,
  PairLockedError,
  verifyClearanceJwt,
} from 'forexnewsradar';

// Leave FNR_API_KEY unset for keyless live EUR/USD; set FNR_API_KEY="<FNR_API_KEY>" for Gold & all 18 pairs
const radar = new ForexNewsRadarClient({ apiKey: process.env.FNR_API_KEY });

// 1. Single-pair pre-trade gate (normalizes MT5 suffixes & Hyperliquid HIP-3 aliases automatically)
const gate = await radar.check('EURUSD.pro', { compact: true, propAccount: true });
console.log({
  symbol: gate.symbol,
  status: gate.status,            // CLEAR | PRE_NEWS | BUY | SELL | VETO
  isPropSafe: gate.isPropSafe,    // strict T-5m/+5m + 4 VETO shields + non-stale
  direction: gate.direction_bias, // BUY | SELL | NEUTRAL
  driftPhase: gate.drift_phase,   // FRESH | ACTIVE_DRIFT | LATE_DRIFT | null
  waitSeconds: gate.wait_seconds,
});

// 2. Single round-trip batch check across FX, Metals, and Hyperliquid HIP-3 perpetuals
const batch = await radar.checkBatch(['EURUSD', 'XAUUSD', 'xyz:GOLD', 'xyz:USDJPY']);
console.log(batch.all_safe, batch.by_requested['xyz:GOLD']?.status);

// 3. Model-agnostic Observation Tensor (JSON or raw 64-byte IEEE-754 little-endian Float32Array)
const tensorJson = await radar.getTensor('EURUSD', { encoding: 'json' });
const tensorF32: Float32Array = await radar.getTensor('EURUSD', { encoding: 'f32le' });
console.log(tensorJson.action_mask, tensorF32.length); // [1, 1, 1, 1], 16

// 4. Short-TTL (30s) Ed25519 Pre-Trade Clearance Capability (`typ: "fnr-clearance+jwt"`) + offline verification
const clearance = await radar.getClearance('EURUSD', {
  propAccount: true,
  agentChecksum: '0'.repeat(64), // optional 64-hex SHA-256 build digest
});
const jwks = await radar.jwks();
const proof = await verifyClearanceJwt(clearance.clearance_jwt, jwks, {
  expectedSymbol: 'EURUSD',
  expectedAgentChecksum: '0'.repeat(64),
  requirePropSafe: true,
});
console.log(proof.valid, proof.allowedToOpenTrade, proof.remainingSec);
```

## Native Zero-Dependency Agent Framework Sub-Exports

### Vercel AI SDK (`forexnewsradar/ai-sdk`)

```ts
import { generateText } from 'ai';
import { ForexNewsRadarClient } from 'forexnewsradar';
import { createForexNewsRadarTools } from 'forexnewsradar/ai-sdk';

const radar = new ForexNewsRadarClient({ apiKey: process.env.FNR_API_KEY });
const tools = createForexNewsRadarTools(radar);

const result = await generateText({
  model, // any Vercel AI SDK model provider
  prompt: 'Check EURUSD and xyz:GOLD macro gates before opening a position.',
  tools,
});
```

### OpenAI Agents SDK (`forexnewsradar/openai-agents`)

```ts
import { Agent } from '@openai/agents';
import { ForexNewsRadarClient } from 'forexnewsradar';
import { createOpenAIAgentsTools } from 'forexnewsradar/openai-agents';

const radar = new ForexNewsRadarClient({ apiKey: process.env.FNR_API_KEY });
const macroGuard = new Agent({
  name: 'MacroExecutionGuard',
  instructions: 'Always call check_prop_trade_gate or check_batch_gates before opening FX/Gold trades. Fail closed on VETO, PRE_NEWS, stale, or 402.',
  tools: [...createOpenAIAgentsTools(radar)],
});
```

### LangChain.js / LangGraph (`forexnewsradar/langgraph`)

```ts
import { ForexNewsRadarClient } from 'forexnewsradar';
import { createLangGraphTools, createMacroGateNode } from 'forexnewsradar/langgraph';

const radar = new ForexNewsRadarClient({ apiKey: process.env.FNR_API_KEY });
const tools = createLangGraphTools(radar);
const macroGateNode = createMacroGateNode(radar, { propAccount: true });
// Wire `macroGateNode` directly into StateGraph before your execution node.
```

### Hyperliquid HIP-3 (`trade.xyz`) & OpenClaw Usage

`normalizeSymbol()` maps Hyperliquid HIP-3 perpetual tickers (`xyz:GOLD` -> `XAUUSD`, `xyz:SILVER` -> `XAGUSD`, `xyz:EURUSD` -> `EURUSD`, `xyz:USDJPY` -> `USDJPY`, including `-PERP` suffixes) natively across `check()`, `checkBatch()`, `getTensor()`, `getClearance()`, and CLI commands while strictly rejecting non-monitored crypto tickers (`xyz:BTC`, `EURUSDT`, `GBPUSDC`).

```ts
import { ForexNewsRadarClient, isHip3Alias, normalizeSymbol } from 'forexnewsradar';

const radar = new ForexNewsRadarClient({ apiKey: process.env.FNR_API_KEY });
const ticker = 'xyz:GOLD';
console.log(isHip3Alias(ticker), normalizeSymbol(ticker)); // true, 'XAUUSD'

// Fail-closed guard for OpenClaw or Hyperliquid execution bots:
const goldGate = await radar.check(ticker, { propAccount: false, failClosed: true });
if (!goldGate.isSafe) {
  console.log(`Switch ${ticker} to reduce-only (${goldGate.veto_reason}), wait ${goldGate.wait_seconds}s`);
}
```

### Multi-LLM Direct Function Calling (Gemini, OpenAI-Compatible, Anthropic)

```ts
import {
  ANTHROPIC_TOOLS,
  ForexNewsRadarClient,
  GEMINI_FUNCTION_DECLARATIONS,
  OPENAI_TOOLS,
  executeToolCall,
} from 'forexnewsradar';

const radar = new ForexNewsRadarClient({ apiKey: process.env.FNR_API_KEY });
const verdict = await executeToolCall(radar, 'check_prop_trade_gate', {
  symbol: 'EURUSD.pro',
  prop_account: true,
});
console.log(OPENAI_TOOLS.length, GEMINI_FUNCTION_DECLARATIONS.length, ANTHROPIC_TOOLS.length, verdict.allowed_to_open_trade);
```

## Error Handling (Fail-Closed by Design)

```ts
import {
  ForexNewsRadarClient,
  PairLockedError,
  RateLimitError,
  TokenExpiredError,
} from 'forexnewsradar';

const radar = new ForexNewsRadarClient({ apiKey: process.env.FNR_API_KEY });

try {
  const gold = await radar.check('XAUUSDm');
  if (!gold.isPropSafe) {
    console.log(`Hold ${gold.symbol}: ${gold.status} (${gold.veto_reason}), wait ${gold.wait_seconds}s`);
  }
} catch (err) {
  if (err instanceof PairLockedError) {
    console.log('7-day free trial (all 18 pairs, no card):', err.trialUrl);
  } else if (err instanceof TokenExpiredError) {
    console.log('Renew in place:', err.renewalUrl);
  } else if (err instanceof RateLimitError) {
    console.log('Retry after (sec):', err.retryAfterSec);
  }
}
```

Pass `{ failClosed: true }` to `client.check()` or `client.checkBatch()` to receive deterministic fail-closed `VETO` objects instead of thrown exceptions.

## API & Sub-Export Reference

| Export / Method | Endpoint / Purpose |
| --- | --- |
| `client.check(symbol, opts)` | `GET /api/v1/pairs/:symbol?compact=1` — Single-pair pre-trade gate. |
| `client.checkBatch(symbols, opts)` | `GET /api/v1/gate/batch?symbols=...` — Multi-pair batch gate with ETag/304 + HIP-3 support. |
| `client.getTensor(symbol, opts)` | `GET /api/v1/tensor/:symbol` (`fnr.tensor.v1` JSON or 64B `f32le` `Float32Array(16)`). |
| `client.getClearance(symbol, opts)` | `GET /api/v1/clearance/:symbol` — Short-TTL Ed25519 clearance capability JWT. |
| `verifyClearanceJwt(jwt, jwks, opts)` | Pure WebCrypto Ed25519 offline clearance verifier (`alg: "EdDSA"` strict). |
| `client.replay(scenarioId, opts)` | `GET /api/v1/replay/:scenarioId` — 19 deterministic settled/fault replay scenarios. |
| `client.pair / board / feed / me / jwks` | Full pair telemetry, 18-pair desk board, macro stream, key status, and Ed25519 JWKS. |
| `forexnewsradar/ai-sdk` | `createForexNewsRadarTools(client)` — Zero-dep Vercel AI SDK tools. |
| `forexnewsradar/openai-agents` | `createOpenAIAgentsTools(client)` — Zero-dep `@openai/agents` `FunctionTool[]`. |
| `forexnewsradar/langgraph` | `createLangGraphTools(client)` & `createMacroGateNode(client)` — LangGraph wrappers. |

## Links & Ecosystem

- **7-Day Free Trial (All 18 Pairs, No Card, Auto-Expires):** [forexnewsradar.com/trial](https://forexnewsradar.com/trial)
- **Live 18-Pair Web Desk & Closed ECN Log:** [forexnewsradar.com](https://forexnewsradar.com)
- **Methodology & 15–30s Post-Print Drift Physics:** [forexnewsradar.com/methodology](https://forexnewsradar.com/methodology)
- **Remote Stateless MCP Server (`com.forexnewsradar/mcp`):** `https://forexnewsradar.com/mcp` ([GitHub](https://github.com/ForexNewsRadar/forexnewsradar-mcp))
- **Official Python SDK (PyPI):** [pypi.org/project/forexnewsradar](https://pypi.org/project/forexnewsradar/)
- **Hugging Face RLVR OpenEnv (Dataset & Live Space):** [macro-prop-gate-rlvr-bench](https://huggingface.co/datasets/ForexNewsRadar/macro-prop-gate-rlvr-bench) · [macro-prop-gate-env Space](https://huggingface.co/spaces/ForexNewsRadar/macro-prop-gate-env) · [Org](https://huggingface.co/ForexNewsRadar)
- **Public Uptime Status:** [status.forexnewsradar.com](https://status.forexnewsradar.com)
- **Interactive API Docs, OpenAPI 3.1.0 & `/llms.txt`:** [forexnewsradar.com/docs](https://forexnewsradar.com/docs) · [forexnewsradar.com/openapi.json](https://forexnewsradar.com/openapi.json) · [forexnewsradar.com/llms.txt](https://forexnewsradar.com/llms.txt)

Fixed-term passes (`$9/30d` single pair · `$29/30d` all 18 pairs, zero auto-renewal) include a 48-hour technical connection guarantee ([Terms §6.1](https://forexnewsradar.com/terms#billing-finality)). Strictly read-only analytical software for informational and engineering integration use: zero custody, zero account management. MIT License.
