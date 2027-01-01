/**
 * First-class multi-LLM function tool definitions and dispatcher for ForexNewsRadar.
 *
 * - `OPENAI_TOOLS`: OpenAI-compatible function tools (OpenAI ChatGPT / Codex, DeepSeek,
 *   Alibaba Qwen, Moonshot Kimi, Zhipu GLM, MiniMax, Doubao, Grok, Ollama, vLLM).
 * - `GEMINI_FUNCTION_DECLARATIONS`: Google Gemini `@google/genai` function declarations.
 * - `ANTHROPIC_TOOLS`: Anthropic Claude SDK tool definitions.
 * - `executeToolCall(client, name, args)`: 1-line fail-closed dispatcher for agent loops.
 */

import type { ForexNewsRadarClient } from './client.ts';
import {
  ForexNewsRadarError,
  PairLockedError,
  RateLimitError,
  TokenExpiredError,
} from './errors.ts';
import type { BoardFilter } from './types.ts';

export interface JsonSchemaProperty {
  type: 'string' | 'boolean' | 'integer' | 'number' | 'array';
  description: string;
  default?: string | boolean | number;
  enum?: readonly string[];
  items?: { type: 'string' };
  minimum?: number;
  maximum?: number;
}

export interface JsonObjectSchema {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
  additionalProperties: false;
}

export interface OpenAIFunctionTool {
  type: 'function';
  function: {
    name: ForexNewsRadarToolName;
    description: string;
    parameters: JsonObjectSchema;
  };
}

export interface GeminiFunctionDeclaration {
  name: ForexNewsRadarToolName;
  description: string;
  parametersJsonSchema: JsonObjectSchema;
}

export interface AnthropicToolDefinition {
  name: ForexNewsRadarToolName;
  description: string;
  input_schema: JsonObjectSchema;
}

export type ForexNewsRadarToolName =
  | 'check_prop_trade_gate'
  | 'get_pair_telemetry'
  | 'list_radar_pairs'
  | 'get_macro_feed'
  | 'get_entitlement_status';

export interface CoreToolSpec {
  name: ForexNewsRadarToolName;
  description: string;
  parameters: JsonObjectSchema;
}

const BOARD_FILTERS: readonly BoardFilter[] = [
  'all',
  'unlocked',
  'active_signals',
  'Metals',
  'USD',
  'EUR',
  'JPY',
  'GBP',
];

export const CORE_TOOL_SPECS: readonly CoreToolSpec[] = Object.freeze<CoreToolSpec[]>([
  {
    name: 'check_prop_trade_gate',
    description:
      'Call before opening or modifying any FX, metals, or Hyperliquid HIP-3 position. Normalizes broker suffixes and HIP-3 aliases automatically (EURUSD.pro, XAUUSDm, GOLD, SILVER, xyz:GOLD, xyz:SILVER, xyz:EURUSD, xyz:USDJPY) and returns deterministic pre-trade flags: prop_safe_to_trade (enforces T-5m PRE_NEWS blackout, 5m post-release prop-firm window, and Whipsaw, Collision, Foreign Noise, and Toxic Window VETO shields), safe_to_trade, direction_bias (BUY | SELL | NEUTRAL), drift_phase, and wait_seconds. Works keyless on EUR/USD; pass FNR_API_KEY for Gold and all 18 pairs.',
    parameters: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description:
            'Pair, metals, or HIP-3 symbol (e.g. "EURUSD", "XAUUSD", "GOLD", "xyz:GOLD", "xyz:EURUSD", "GBPUSD", "USDJPY", or broker-suffixed "EURUSD.pro" / "XAUUSDm"). Defaults to "EURUSD".',
          default: 'EURUSD',
        },
        prop_account: {
          type: 'boolean',
          description:
            'When true (default), enforces strict prop-firm T-5m pre-news and 5m post-release windows plus all VETO shields. Set false to check raw ECN liquidity and whipsaw safety only.',
          default: true,
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'get_pair_telemetry',
    description:
      'Returns full real-time macro telemetry for one of the 18 monitored FX, Gold (XAUUSD / xyz:GOLD), or Silver (XAGUSD / xyz:SILVER) instruments: live_state (CLEAR | PRE_NEWS | BUY | SELL | VETO), agent_guidance, next high-impact catalyst countdown, recent unrevised macro prints (Actual vs Forecast, ACTIVE vs SETTLED lifecycle), and recent closed Live ECN trades (TP, SL, TIME_EXIT).',
    parameters: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description:
            'Instrument symbol (e.g. "EURUSD", "XAUUSD", "GOLD", "xyz:GOLD", "GBPUSD", "USDJPY", "XAGUSD"). Broker suffixes and HIP-3 aliases normalize automatically. Defaults to "EURUSD".',
          default: 'EURUSD',
        },
        max_releases: {
          type: 'integer',
          description: 'Maximum recent macro releases to include (integer 1 to 15, default 5).',
          minimum: 1,
          maximum: 15,
          default: 5,
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'list_radar_pairs',
    description:
      'Returns the live multi-pair board across all 18 monitored FX Majors, JPY Crosses, Gold (XAUUSD), and Silver (XAGUSD) spanning Tokyo, London, and New York sessions. Use this to scan which pairs hold an active BUY/SELL follow-through verdict or active VETO halt.',
    parameters: {
      type: 'object',
      properties: {
        filter: {
          type: 'string',
          enum: BOARD_FILTERS,
          description:
            'Optional board filter: "all", "unlocked", "active_signals", "Metals", "USD", "EUR", "JPY", or "GBP". Defaults to "all".',
          default: 'all',
        },
        compact: {
          type: 'boolean',
          description:
            'When true (default), returns compact per-pair rows for minimal token usage; set false to include latest release and closed-trade summaries.',
          default: true,
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'get_macro_feed',
    description:
      'Returns a unified stream of upcoming high-impact macro releases (scheduled_at, starts_in_sec, pre_veto_minutes), active PRE_NEWS and VETO locks, and recent macro prints scoped to unlocked pairs. Filter by ISO currency or instrument symbol.',
    parameters: {
      type: 'object',
      properties: {
        currency: {
          type: 'string',
          description:
            'Optional ISO currency code filter: USD, EUR, GBP, JPY, AUD, CAD, CHF, or NZD.',
        },
        symbol: {
          type: 'string',
          description:
            'Optional instrument symbol filter (e.g. "XAUUSD", "xyz:GOLD", or "EURUSD").',
        },
        limit: {
          type: 'integer',
          description: 'Maximum recent historical releases to include (integer 0 to 25, default 8).',
          minimum: 0,
          maximum: 25,
          default: 8,
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'get_entitlement_status',
    description:
      'Checks current ForexNewsRadar API access mode, rate-limit quota, unlocked market scope, and token expiration timestamp via /api/v1/me.',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
  },
]);

/**
 * OpenAI-compatible tool definitions (works with OpenAI ChatGPT / Agents SDK, DeepSeek,
 * Alibaba Qwen, Moonshot Kimi, Zhipu GLM, MiniMax, Doubao, xAI Grok, Ollama, and vLLM).
 */
export const OPENAI_TOOLS: readonly OpenAIFunctionTool[] = Object.freeze(
  CORE_TOOL_SPECS.map((spec) => ({
    type: 'function' as const,
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  })),
);

/**
 * Google Gemini `@google/genai` `functionDeclarations` array.
 */
export const GEMINI_FUNCTION_DECLARATIONS: readonly GeminiFunctionDeclaration[] = Object.freeze(
  CORE_TOOL_SPECS.map((spec) => ({
    name: spec.name,
    description: spec.description,
    parametersJsonSchema: spec.parameters,
  })),
);

/**
 * Anthropic Claude SDK tool definitions (`input_schema`).
 */
export const ANTHROPIC_TOOLS: readonly AnthropicToolDefinition[] = Object.freeze(
  CORE_TOOL_SPECS.map((spec) => ({
    name: spec.name,
    description: spec.description,
    input_schema: spec.parameters,
  })),
);

export function parseToolArgs(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function asBoardFilter(value: unknown): BoardFilter {
  if (typeof value !== 'string') return 'all';
  const low = value.trim().toLowerCase();
  const map: Record<string, BoardFilter> = {
    all: 'all',
    unlocked: 'unlocked',
    active_signals: 'active_signals',
    metals: 'Metals',
    usd: 'USD',
    eur: 'EUR',
    jpy: 'JPY',
    gbp: 'GBP',
  };
  return map[low] ?? 'all';
}

export function formatToolError(err: unknown): Record<string, unknown> {
  if (err instanceof PairLockedError) {
    return {
      ok: false,
      unlocked: false,
      allowed_to_open_trade: false,
      prop_safe_to_trade: false,
      safe_to_trade: false,
      status: 'LOCKED_PRO_PAIR',
      symbol: err.symbol,
      display: err.display,
      http_status: 402,
      error: 'pair_locked',
      free_trial_url: err.trialUrl,
      unlock_pair_url: err.unlockPairUrl,
      unlock_all_18_url: err.unlockAllUrl,
      auth_hint: err.authHint,
      ...(err.x402 ? { pay_per_call_x402: err.x402 } : {}),
      message: err.message,
    };
  }
  if (err instanceof TokenExpiredError) {
    return {
      ok: false,
      allowed_to_open_trade: false,
      prop_safe_to_trade: false,
      safe_to_trade: false,
      http_status: 401,
      error: err.errorCode,
      renewal_url: err.renewalUrl,
      upgrade_url: err.upgradeUrl,
      hint: err.renewalHint,
      message: err.message,
    };
  }
  if (err instanceof RateLimitError) {
    return {
      ok: false,
      allowed_to_open_trade: false,
      prop_safe_to_trade: false,
      safe_to_trade: false,
      http_status: 429,
      error: 'rate_limited',
      retry_after_sec: err.retryAfterSec,
      message: err.message,
    };
  }
  if (err instanceof ForexNewsRadarError) {
    return {
      ok: false,
      allowed_to_open_trade: false,
      prop_safe_to_trade: false,
      safe_to_trade: false,
      http_status: err.statusCode,
      error: err.errorCode,
      message: err.message,
    };
  }
  return {
    ok: false,
    allowed_to_open_trade: false,
    prop_safe_to_trade: false,
    safe_to_trade: false,
    error: 'tool_execution_error',
    message: err instanceof Error ? err.message : String(err),
  };
}

/**
 * Executes a ForexNewsRadar LLM tool call using the supplied client.
 * Accepts either a parsed object or a raw JSON argument string.
 * Always returns a plain JSON-serializable object and fails closed on 401/402/429/network errors.
 */
export async function executeToolCall(
  client: ForexNewsRadarClient,
  name: string,
  args?: Record<string, unknown> | string | null,
): Promise<Record<string, unknown>> {
  const parsed = parseToolArgs(args);

  try {
    if (name === 'check_prop_trade_gate') {
      const symbol =
        typeof parsed.symbol === 'string' && parsed.symbol.trim() ? parsed.symbol : 'EURUSD';
      const propAccount = typeof parsed.prop_account === 'boolean' ? parsed.prop_account : true;
      const result = await client.check(symbol, { compact: false, propAccount });
      const latestRelease = result.detail?.recent_releases?.[0] ?? null;
      return {
        ok: result.ok,
        unlocked: true,
        symbol: result.symbol,
        display: result.detail?.display ?? result.symbol,
        prop_account_mode: propAccount,
        allowed_to_open_trade: result.allowed_to_open_trade,
        prop_safe_to_trade: result.prop_safe_to_trade,
        safe_to_trade: result.safe_to_trade,
        radar_stale: result.stale,
        status: result.status,
        direction_bias: result.direction_bias,
        impulse_level: result.impulse_level,
        signal_age_sec: result.signal_age_sec,
        signal_expires_at: result.signal_expires_at,
        drift_phase: result.drift_phase,
        recommended_action: result.detail?.agent_guidance?.recommended_action ?? result.status,
        trader_headline: result.detail?.agent_guidance?.trader_headline ?? result.status,
        explanation: result.detail?.agent_guidance?.explanation ?? '',
        wait_seconds: result.wait_seconds,
        veto_reason: result.veto_reason,
        next_event: result.detail?.next_event ?? null,
        latest_release: latestRelease,
        generated_at: result.detail?.generated_at ?? result.updated_at,
      };
    }

    if (name === 'get_pair_telemetry') {
      const symbol =
        typeof parsed.symbol === 'string' && parsed.symbol.trim() ? parsed.symbol : 'EURUSD';
      const rawMax = typeof parsed.max_releases === 'number' ? parsed.max_releases : 5;
      const maxReleases = Math.max(1, Math.min(15, Math.floor(rawMax)));
      const detail = await client.pair(symbol);
      return {
        ...detail,
        unlocked: true,
        recent_releases: Array.isArray(detail.recent_releases)
          ? detail.recent_releases.slice(0, maxReleases)
          : [],
      };
    }

    if (name === 'list_radar_pairs') {
      const filter = asBoardFilter(parsed.filter);
      const compact = typeof parsed.compact === 'boolean' ? parsed.compact : true;
      const boardRes = await client.board({ compact, filter });
      return boardRes as unknown as Record<string, unknown>;
    }

    if (name === 'get_macro_feed') {
      const currency =
        typeof parsed.currency === 'string' && parsed.currency.trim()
          ? parsed.currency.trim().toUpperCase()
          : undefined;
      const symbol =
        typeof parsed.symbol === 'string' && parsed.symbol.trim()
          ? parsed.symbol.trim()
          : undefined;
      const limit =
        typeof parsed.limit === 'number' && Number.isFinite(parsed.limit)
          ? Math.max(0, Math.min(25, Math.floor(parsed.limit)))
          : 8;
      const feedRes = await client.feed({ currency, symbol, limit });
      return feedRes as unknown as Record<string, unknown>;
    }

    if (name === 'get_entitlement_status') {
      const meRes = await client.me();
      return meRes as unknown as Record<string, unknown>;
    }

    return {
      ok: false,
      allowed_to_open_trade: false,
      prop_safe_to_trade: false,
      safe_to_trade: false,
      error: 'unknown_tool',
      message: `Unknown ForexNewsRadar tool: "${name}".`,
    };
  } catch (err: unknown) {
    return formatToolError(err);
  }
}
