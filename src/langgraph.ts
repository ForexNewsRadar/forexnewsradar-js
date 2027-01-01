/**
 * Zero-dependency LangChain.js & LangGraph tool wrappers (`forexnewsradar/langgraph`).
 *
 * Implements the structural `StructuredToolInterface` contract (`name`, `description`, `schema`,
 * `invoke`, `call`, `func`, `lc_namespace`) plus a ready-to-wire `createMacroGateNode` state node
 * for LangGraph `StateGraph` trading workflows with zero runtime dependencies.
 *
 * @module
 */

import { ForexNewsRadarClient } from './client.ts';
import {
  CORE_TOOL_SPECS,
  executeToolCall,
  formatToolError,
  parseToolArgs,
} from './tools.ts';
import type { JsonObjectSchema } from './tools.ts';
import type { ForexNewsRadarClientOptions, GateCheckResult } from './types.ts';

export type LangGraphToolName =
  | 'check_prop_trade_gate'
  | 'check_batch_gates'
  | 'get_clearance_ticket'
  | 'get_pair_telemetry'
  | 'list_radar_pairs'
  | 'get_macro_feed'
  | 'get_entitlement_status';

export interface LangGraphToolWrapper {
  readonly lc_namespace: readonly ['forexnewsradar', 'tools'];
  readonly name: LangGraphToolName;
  readonly description: string;
  readonly schema: JsonObjectSchema;
  readonly returnDirect: boolean;
  func(input: Record<string, unknown> | string): Promise<string>;
  invoke(input: Record<string, unknown> | string): Promise<string>;
  call(input: Record<string, unknown> | string): Promise<string>;
}

export interface MacroGateGraphState {
  symbol: string;
  prop_account?: boolean;
  gate_verdict?: GateCheckResult;
  allowed_to_open_trade?: boolean;
  [key: string]: unknown;
}

export interface MacroGateNodeOptions {
  /** Default `prop_account` mode when not provided in graph state (default `true`). */
  propAccount?: boolean;
}

interface LangGraphSpec {
  readonly name: LangGraphToolName;
  readonly description: string;
  readonly parameters: JsonObjectSchema;
}

const LANGGRAPH_SPECS: readonly LangGraphSpec[] = Object.freeze<LangGraphSpec[]>([
  ...CORE_TOOL_SPECS,
  {
    name: 'check_batch_gates',
    description:
      'Batch check multiple FX, Gold/Silver, or Hyperliquid HIP-3 symbols (e.g. ["EURUSD","XAUUSD","xyz:GOLD"]) via GET /api/v1/gate/batch.',
    parameters: {
      type: 'object',
      properties: {
        symbols: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of symbols to evaluate in one call.',
        },
        prop_account: {
          type: 'boolean',
          description: 'Enforce strict prop-firm T-5m/+5m blackout windows (default true).',
          default: true,
        },
      },
      required: ['symbols'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_clearance_ticket',
    description:
      'Fetch a short-TTL Ed25519 signed Pre-Trade Clearance JWT via GET /api/v1/clearance/:symbol.',
    parameters: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Instrument symbol (e.g. "EURUSD", "XAUUSD", "xyz:GOLD").',
          default: 'EURUSD',
        },
        prop_account: {
          type: 'boolean',
          description: 'Enforce strict prop-firm rules (default true).',
          default: true,
        },
        agent_checksum: {
          type: 'string',
          description: 'Optional SHA-256 checksum binding the clearance ticket.',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
]);

async function executeLangGraphTool(
  client: ForexNewsRadarClient,
  name: LangGraphToolName,
  rawInput: Record<string, unknown> | string,
): Promise<string> {
  const parsed = parseToolArgs(rawInput);
  try {
    if (name === 'check_batch_gates') {
      const symbols = Array.isArray(parsed.symbols)
        ? parsed.symbols.map((s) => String(s))
        : ['EURUSD'];
      const propAccount = typeof parsed.prop_account === 'boolean' ? parsed.prop_account : true;
      const res = await client.checkBatch(symbols, { propAccount, failClosed: true });
      return JSON.stringify(res);
    }
    if (name === 'get_clearance_ticket') {
      const symbol =
        typeof parsed.symbol === 'string' && parsed.symbol.trim() ? parsed.symbol : 'EURUSD';
      const propAccount = typeof parsed.prop_account === 'boolean' ? parsed.prop_account : true;
      const agentChecksum =
        typeof parsed.agent_checksum === 'string' && parsed.agent_checksum.trim()
          ? parsed.agent_checksum.trim()
          : undefined;
      const res = await client.getClearance(symbol, { propAccount, agentChecksum });
      return JSON.stringify(res);
    }
    const res = await executeToolCall(client, name, parsed);
    return JSON.stringify(res);
  } catch (err: unknown) {
    return JSON.stringify(formatToolError(err));
  }
}

/**
 * Creates LangChain.js / LangGraph `ToolNode`-compatible zero-dependency tool wrappers.
 */
export function createLangGraphTools(
  clientOrOptions?: ForexNewsRadarClient | ForexNewsRadarClientOptions,
): readonly LangGraphToolWrapper[] {
  const client =
    clientOrOptions instanceof ForexNewsRadarClient
      ? clientOrOptions
      : new ForexNewsRadarClient(clientOrOptions);

  return LANGGRAPH_SPECS.map((spec) => {
    const run = (input: Record<string, unknown> | string): Promise<string> =>
      executeLangGraphTool(client, spec.name, input);
    return {
      lc_namespace: ['forexnewsradar', 'tools'] as const,
      name: spec.name,
      description: spec.description,
      schema: spec.parameters,
      returnDirect: false,
      func: run,
      invoke: run,
      call: run,
    };
  });
}

/**
 * Creates a fail-closed LangGraph `StateGraph` node function that evaluates the macro gate
 * for `state.symbol` and returns `{ gate_verdict, allowed_to_open_trade }`.
 */
export function createMacroGateNode(
  clientOrOptions?: ForexNewsRadarClient | ForexNewsRadarClientOptions,
  options: MacroGateNodeOptions = {},
): (state: MacroGateGraphState) => Promise<{
  gate_verdict: GateCheckResult;
  allowed_to_open_trade: boolean;
}> {
  const client =
    clientOrOptions instanceof ForexNewsRadarClient
      ? clientOrOptions
      : new ForexNewsRadarClient(clientOrOptions);
  const defaultProp = options.propAccount ?? true;

  return async (state: MacroGateGraphState) => {
    const symbol = typeof state?.symbol === 'string' && state.symbol.trim() ? state.symbol : 'EURUSD';
    const propAccount = typeof state?.prop_account === 'boolean' ? state.prop_account : defaultProp;
    const verdict = await client.check(symbol, {
      compact: true,
      propAccount,
      failClosed: true,
    });
    return {
      gate_verdict: verdict,
      allowed_to_open_trade: verdict.allowed_to_open_trade,
    };
  };
}
