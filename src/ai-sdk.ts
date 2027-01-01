/**
 * Zero-dependency Vercel AI SDK adapter (`forexnewsradar/ai-sdk`).
 *
 * Returns structurally-typed tool definitions with JSON Schema parameters (zero Zod / `ai`
 * runtime dependencies) compatible with Vercel AI SDK `generateText` / `streamText` tools.
 *
 * @module
 */

import { ForexNewsRadarClient } from './client.ts';
import { CORE_TOOL_SPECS, executeToolCall, formatToolError } from './tools.ts';
import type { ForexNewsRadarClientOptions } from './types.ts';
import type { JsonObjectSchema } from './tools.ts';

/**
 * Structural Vercel AI SDK JSON Schema wrapper (matches `jsonSchema(...)` shape without runtime deps).
 */
export interface VercelAiJsonSchemaWrapper {
  readonly jsonSchema: JsonObjectSchema;
  readonly _type?: Record<string, unknown>;
}

/**
 * Structural Vercel AI SDK compatible tool definition (`parameters` for v4 + `inputSchema` for v5).
 */
export interface VercelAiTool<TArgs extends Record<string, unknown> = Record<string, unknown>> {
  readonly description: string;
  readonly parameters: VercelAiJsonSchemaWrapper;
  readonly inputSchema: VercelAiJsonSchemaWrapper;
  execute(args: TArgs): Promise<Record<string, unknown>>;
}

export interface ForexNewsRadarAiSdkTools {
  readonly check_prop_trade_gate: VercelAiTool<{ symbol?: string; prop_account?: boolean }>;
  readonly check_batch_gates: VercelAiTool<{ symbols: readonly string[]; prop_account?: boolean }>;
  readonly get_clearance_ticket: VercelAiTool<{
    symbol?: string;
    prop_account?: boolean;
    agent_checksum?: string;
  }>;
  readonly get_pair_telemetry: VercelAiTool<{ symbol?: string; max_releases?: number }>;
  readonly list_radar_pairs: VercelAiTool<{ filter?: string; compact?: boolean }>;
  readonly get_macro_feed: VercelAiTool<{ currency?: string; symbol?: string; limit?: number }>;
  readonly get_entitlement_status: VercelAiTool<Record<string, never>>;
}

function wrapSchema(schema: JsonObjectSchema): VercelAiJsonSchemaWrapper {
  return Object.freeze({ jsonSchema: schema });
}

const BATCH_SCHEMA: JsonObjectSchema = {
  type: 'object',
  properties: {
    symbols: {
      type: 'array',
      items: { type: 'string' },
      description:
        'List of FX, metals, or Hyperliquid HIP-3 symbols (e.g. ["EURUSD", "XAUUSD", "xyz:GOLD"]).',
    },
    prop_account: {
      type: 'boolean',
      description: 'Enforce strict prop-firm T-5m/+5m news windows plus all VETO shields (default true).',
      default: true,
    },
  },
  required: ['symbols'],
  additionalProperties: false,
};

const CLEARANCE_SCHEMA: JsonObjectSchema = {
  type: 'object',
  properties: {
    symbol: {
      type: 'string',
      description:
        'Canonical, broker-suffixed, or HIP-3 symbol (e.g. "EURUSD", "XAUUSD", "xyz:GOLD"). Defaults to "EURUSD".',
      default: 'EURUSD',
    },
    prop_account: {
      type: 'boolean',
      description: 'Enforce strict prop-firm blackout rules in the signed clearance ticket (default true).',
      default: true,
    },
    agent_checksum: {
      type: 'string',
      description: 'Optional SHA-256 checksum binding the clearance ticket to a specific agent build.',
    },
  },
  required: [],
  additionalProperties: false,
};

/**
 * Creates a zero-dependency Vercel AI SDK tool map backed by `ForexNewsRadarClient`.
 * Every tool fails closed on HTTP 401/402/429, stale feeds, or transport errors.
 */
export function createForexNewsRadarTools(
  clientOrOptions?: ForexNewsRadarClient | ForexNewsRadarClientOptions,
): ForexNewsRadarAiSdkTools {
  const client =
    clientOrOptions instanceof ForexNewsRadarClient
      ? clientOrOptions
      : new ForexNewsRadarClient(clientOrOptions);

  const specMap = new Map(CORE_TOOL_SPECS.map((s) => [s.name, s]));
  const gateSpec = specMap.get('check_prop_trade_gate')!;
  const pairSpec = specMap.get('get_pair_telemetry')!;
  const boardSpec = specMap.get('list_radar_pairs')!;
  const feedSpec = specMap.get('get_macro_feed')!;
  const meSpec = specMap.get('get_entitlement_status')!;

  const gateSchema = wrapSchema(gateSpec.parameters);
  const batchSchema = wrapSchema(BATCH_SCHEMA);
  const clearanceSchema = wrapSchema(CLEARANCE_SCHEMA);
  const pairSchema = wrapSchema(pairSpec.parameters);
  const boardSchema = wrapSchema(boardSpec.parameters);
  const feedSchema = wrapSchema(feedSpec.parameters);
  const meSchema = wrapSchema(meSpec.parameters);

  return {
    check_prop_trade_gate: {
      description: gateSpec.description,
      parameters: gateSchema,
      inputSchema: gateSchema,
      execute: (args) => executeToolCall(client, 'check_prop_trade_gate', args),
    },
    check_batch_gates: {
      description:
        'Check multiple FX, Gold/Silver, or Hyperliquid HIP-3 symbols (e.g. EURUSD, XAUUSD, xyz:GOLD) in one round-trip via GET /api/v1/gate/batch.',
      parameters: batchSchema,
      inputSchema: batchSchema,
      execute: async (args) => {
        try {
          const symbols = Array.isArray(args?.symbols) ? args.symbols : ['EURUSD'];
          const propAccount = typeof args?.prop_account === 'boolean' ? args.prop_account : true;
          const res = await client.checkBatch(symbols, { propAccount, failClosed: true });
          return res as unknown as Record<string, unknown>;
        } catch (err: unknown) {
          return formatToolError(err);
        }
      },
    },
    get_clearance_ticket: {
      description:
        'Request a short-TTL Ed25519 cryptographically signed Pre-Trade Clearance JWT via GET /api/v1/clearance/:symbol for offline verification by Cedar/OPA execution firewalls.',
      parameters: clearanceSchema,
      inputSchema: clearanceSchema,
      execute: async (args) => {
        try {
          const symbol = typeof args?.symbol === 'string' && args.symbol.trim() ? args.symbol : 'EURUSD';
          const propAccount = typeof args?.prop_account === 'boolean' ? args.prop_account : true;
          const agentChecksum =
            typeof args?.agent_checksum === 'string' && args.agent_checksum.trim()
              ? args.agent_checksum.trim()
              : undefined;
          const res = await client.getClearance(symbol, { propAccount, agentChecksum });
          return res as unknown as Record<string, unknown>;
        } catch (err: unknown) {
          return formatToolError(err);
        }
      },
    },
    get_pair_telemetry: {
      description: pairSpec.description,
      parameters: pairSchema,
      inputSchema: pairSchema,
      execute: (args) => executeToolCall(client, 'get_pair_telemetry', args),
    },
    list_radar_pairs: {
      description: boardSpec.description,
      parameters: boardSchema,
      inputSchema: boardSchema,
      execute: (args) => executeToolCall(client, 'list_radar_pairs', args),
    },
    get_macro_feed: {
      description: feedSpec.description,
      parameters: feedSchema,
      inputSchema: feedSchema,
      execute: (args) => executeToolCall(client, 'get_macro_feed', args),
    },
    get_entitlement_status: {
      description: meSpec.description,
      parameters: meSchema,
      inputSchema: meSchema,
      execute: (args) => executeToolCall(client, 'get_entitlement_status', args),
    },
  };
}
