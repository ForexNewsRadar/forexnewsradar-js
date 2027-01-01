/**
 * Zero-dependency OpenAI Agents SDK (`@openai/agents`) adapter (`forexnewsradar/openai-agents`).
 *
 * Exports structurally-typed `FunctionTool` objects matching `@openai/agents`'s runtime contract
 * (`type: 'function'`, `name`, `description`, `parameters`, `strict`, `needsApproval`, `isEnabled`, `invoke`)
 * with zero runtime dependencies and strict fail-closed execution.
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
import type { ForexNewsRadarClientOptions } from './types.ts';

export type OpenAIAgentsToolName =
  | 'check_prop_trade_gate'
  | 'check_batch_gates'
  | 'get_clearance_ticket'
  | 'get_pair_telemetry'
  | 'list_radar_pairs'
  | 'get_macro_feed'
  | 'get_entitlement_status';

export interface OpenAIAgentsFunctionTool {
  readonly type: 'function';
  readonly name: OpenAIAgentsToolName;
  readonly description: string;
  readonly parameters: JsonObjectSchema;
  readonly strict: false;
  needsApproval(runContext?: unknown, parameters?: unknown, callId?: string): Promise<boolean>;
  isEnabled(runContext?: unknown): Promise<boolean>;
  invoke(runContext: unknown, input: string): Promise<string>;
  execute(args?: Record<string, unknown> | string | null): Promise<Record<string, unknown>>;
}

interface ExtendedSpec {
  readonly name: OpenAIAgentsToolName;
  readonly description: string;
  readonly parameters: JsonObjectSchema;
}

const EXTRA_SPECS: readonly ExtendedSpec[] = Object.freeze<ExtendedSpec[]>([
  {
    name: 'check_batch_gates',
    description:
      'Batch check multiple FX, Gold/Silver, or Hyperliquid HIP-3 symbols (e.g. ["EURUSD","XAUUSD","xyz:GOLD"]) in a single GET /api/v1/gate/batch call.',
    parameters: {
      type: 'object',
      properties: {
        symbols: {
          type: 'array',
          items: { type: 'string' },
          description: 'Array of canonical, broker-suffixed, or HIP-3 symbols.',
        },
        prop_account: {
          type: 'boolean',
          description: 'Enforce prop-firm T-5m/+5m news windows and all VETO shields (default true).',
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
      'Issue a short-TTL Ed25519 signed Pre-Trade Clearance JWT via GET /api/v1/clearance/:symbol for offline verification by execution firewalls.',
    parameters: {
      type: 'object',
      properties: {
        symbol: {
          type: 'string',
          description: 'Canonical, broker-suffixed, or HIP-3 symbol (e.g. "EURUSD", "XAUUSD", "xyz:GOLD").',
          default: 'EURUSD',
        },
        prop_account: {
          type: 'boolean',
          description: 'Enforce strict prop-firm rules (default true).',
          default: true,
        },
        agent_checksum: {
          type: 'string',
          description: 'Optional SHA-256 agent build checksum to embed in signed claims.',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
]);

export const OPENAI_AGENTS_TOOL_SPECS: readonly ExtendedSpec[] = Object.freeze([
  ...CORE_TOOL_SPECS,
  ...EXTRA_SPECS,
]);

async function dispatchExtended(
  client: ForexNewsRadarClient,
  name: OpenAIAgentsToolName,
  args?: Record<string, unknown> | string | null,
): Promise<Record<string, unknown>> {
  const parsed = parseToolArgs(args);
  try {
    if (name === 'check_batch_gates') {
      const symbols = Array.isArray(parsed.symbols)
        ? parsed.symbols.map((s) => String(s))
        : ['EURUSD'];
      const propAccount = typeof parsed.prop_account === 'boolean' ? parsed.prop_account : true;
      const res = await client.checkBatch(symbols, { propAccount, failClosed: true });
      return res as unknown as Record<string, unknown>;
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
      return res as unknown as Record<string, unknown>;
    }
    return executeToolCall(client, name, parsed);
  } catch (err: unknown) {
    return formatToolError(err);
  }
}

/**
 * Builds `@openai/agents`-compatible `FunctionTool[]` ready to pass directly into
 * `new Agent({ name: 'MacroGuard', tools: createOpenAIAgentsTools(client) })`.
 */
export function createOpenAIAgentsTools(
  clientOrOptions?: ForexNewsRadarClient | ForexNewsRadarClientOptions,
): readonly OpenAIAgentsFunctionTool[] {
  const client =
    clientOrOptions instanceof ForexNewsRadarClient
      ? clientOrOptions
      : new ForexNewsRadarClient(clientOrOptions);

  return OPENAI_AGENTS_TOOL_SPECS.map((spec) => ({
    type: 'function' as const,
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters,
    strict: false as const,
    needsApproval: async (): Promise<boolean> => false,
    isEnabled: async (): Promise<boolean> => true,
    execute: (args?: Record<string, unknown> | string | null): Promise<Record<string, unknown>> =>
      dispatchExtended(client, spec.name, args),
    invoke: async (_runContext: unknown, input: string): Promise<string> => {
      const result = await dispatchExtended(client, spec.name, input);
      return JSON.stringify(result);
    },
  }));
}
