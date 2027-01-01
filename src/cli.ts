/**
 * Zero-dependency agent-native CLI runner for ForexNewsRadar.
 *
 * Non-TTY auto-JSON: when stdout is piped (e.g. coding agents, shell pipelines, CI),
 * structured JSON is emitted automatically unless `--text` is passed.
 *
 * Deterministic fail-closed exit codes (`check`, `doctor`, `replay`, `batch`):
 * - `0` = healthy / safe to trade
 * - `2` = blocked (`VETO`, `PRE_NEWS`, prop-firm window, stale heartbeat, or locked Pro pair)
 * - `1` = error (auth, rate limit, bad arguments, invariant failure, or network error)
 */

import { ForexNewsRadarClient, SDK_VERSION } from './client.ts';
import {
  ForexNewsRadarError,
  PairLockedError,
  RateLimitError,
  TokenExpiredError,
} from './errors.ts';
import type {
  BatchGateResponse,
  BoardResponse,
  CompactPairResponse,
  DoctorCheckItem,
  DoctorReport,
  GateCheckResult,
  MacroFeedResponse,
  MeResponse,
  PairDetailResponse,
  ReplayCatalogResponse,
} from './types.ts';

export interface CliIO {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  /** When `false`, emits JSON automatically unless `--text` is explicitly passed. */
  isTty?: boolean;
  env?: Record<string, string | undefined>;
  fetch?: typeof globalThis.fetch;
  baseUrl?: string;
}

const DEFAULT_TRIAL_HANDOFF =
  'Unlock Gold (XAUUSD / xyz:GOLD) & all 18 pairs free for 7 days (email only, no card): https://forexnewsradar.com/trial';

function formatCountdown(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return 'none scheduled';
  }
  const sec = Math.max(0, Math.floor(seconds));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const remS = sec % 60;
  if (mins < 60) return `${mins}m ${String(remS).padStart(2, '0')}s`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return `${hrs}h ${String(remM).padStart(2, '0')}m`;
  const days = Math.floor(hrs / 24);
  const remH = hrs % 24;
  return `${days}d ${remH}h`;
}

const HELP_TEXT = `forexnewsradar v${SDK_VERSION} — Fail-closed FX, Gold & HIP-3 macro direction and VETO gate CLI

Usage:
  forexnewsradar doctor [SYMBOL] [--json] [--text] [--api-key <KEY>]
  forexnewsradar check [SYMBOL] [--no-prop] [--full] [--json] [--text] [--api-key <KEY>]
  forexnewsradar batch <SYM1,SYM2,...> [--no-prop] [--json] [--text] [--api-key <KEY>]
  forexnewsradar replay [SCENARIO_ID] [--t <SEC>] [--symbol <SYM>] [--full] [--json] [--text]
  forexnewsradar pair [SYMBOL] [--json] [--text] [--api-key <KEY>]
  forexnewsradar board [--full] [--filter <FILTER>] [--json] [--text] [--api-key <KEY>]
  forexnewsradar feed [--currency <ISO>] [--symbol <SYM>] [--limit <N>] [--json] [--text]
  forexnewsradar me [--json] [--text] [--api-key <KEY>]

Notes:
  - Non-TTY stdout automatically outputs JSON (override with --text or --json).
  - Supports broker suffixes (EURUSD.pro, XAUUSDm, GOLD) and Hyperliquid HIP-3 (xyz:GOLD, xyz:EURUSD).

Exit codes (doctor / check / batch / replay):
  0  Healthy / safe to trade
  2  Blocked (VETO, PRE_NEWS, prop-firm window, stale feed, or locked Pro pair)
  1  Error (auth, rate limit, invalid usage, replay invariant failure, or network failure)

Environment:
  FNR_API_KEY   Optional API key (leave unset for free live EUR/USD).
                7-day no-card trial (all 18 pairs): https://forexnewsradar.com/trial`;

function renderCheck(verdict: GateCheckResult, out: (line: string) => void): void {
  const gate = verdict.isSafe
    ? 'SAFE TO TRADE'
    : `DO NOT TRADE (${verdict.veto_reason || verdict.status})`;
  out(`${verdict.symbol}  |  ${verdict.status}  |  ${gate}`);
  out(`  Direction Bias : ${verdict.direction_bias}`);
  out(`  Prop-Firm Safe : ${verdict.isPropSafe ? 'YES' : 'NO'}`);
  if (verdict.status === 'BUY' || verdict.status === 'SELL') {
    const phase = verdict.drift_phase ? ` | ${verdict.drift_phase}` : '';
    const age =
      verdict.signal_age_sec !== null ? ` (${formatCountdown(verdict.signal_age_sec)} ago)` : '';
    out(`  Drift Context  : Level ${verdict.impulse_level}/4${phase}${age}`);
  }
  if (verdict.surprise_z !== null) {
    const sign = verdict.surprise_z >= 0 ? '+' : '';
    out(`  Print Surprise : ${sign}${verdict.surprise_z.toFixed(2)} sigma`);
  }
  if (verdict.next_event_sec !== null) {
    out(`  Next Catalyst  : in ${formatCountdown(verdict.next_event_sec)}`);
  }
  if (verdict.wait_seconds > 0) {
    out(`  Wait Required  : ${formatCountdown(verdict.wait_seconds)}`);
  }
  if (verdict.updated_at) {
    out(`  Last Updated   : ${verdict.updated_at}`);
  }
}

function renderBatch(batch: BatchGateResponse, out: (line: string) => void): void {
  out(
    `ForexNewsRadar Batch Gate  |  ${batch.items.length} symbols  |  All Safe: ${batch.all_safe ? 'YES' : 'NO'}`,
  );
  out('-'.repeat(78));
  out(
    `${'INPUT'.padEnd(14)} ${'CANON'.padEnd(9)} ${'STATUS'.padEnd(10)} ${'GATE'.padEnd(10)} ${'BIAS'.padEnd(9)} REASON / WAIT`,
  );
  out('-'.repeat(78));
  for (const item of batch.items) {
    const inputLabel = item.requested_symbol ?? item.symbol;
    const gate = item.locked ? 'LOCKED' : item.isSafe ? 'SAFE' : 'BLOCKED';
    const detail = item.locked
      ? 'PRO PAIR (402)'
      : item.veto_reason
        ? `${item.veto_reason}${item.wait_seconds > 0 ? ` (${formatCountdown(item.wait_seconds)})` : ''}`
        : item.wait_seconds > 0
          ? `wait ${formatCountdown(item.wait_seconds)}`
          : 'ok';
    out(
      `${inputLabel.padEnd(14)} ${item.symbol.padEnd(9)} ${item.status.padEnd(10)} ${gate.padEnd(10)} ${item.direction_bias.padEnd(9)} ${detail}`,
    );
  }
  if (batch.trial_url) {
    out(`Trial handoff: ${DEFAULT_TRIAL_HANDOFF}`);
  }
}

function renderReplayCatalog(catalog: ReplayCatalogResponse, out: (line: string) => void): void {
  out(
    `ForexNewsRadar Deterministic Replay Sandbox  |  ${catalog.total_scenarios} scenarios (${catalog.historical_count} settled >=36h · ${catalog.fault_injection_count} fault)`,
  );
  out('-'.repeat(78));
  for (const s of catalog.scenarios) {
    const tag = s.category === 'fault_injection' ? '[FAULT]' : '[HIST] ';
    out(`${tag} ${s.id.padEnd(32)} ${s.default_symbol.padEnd(7)} ${s.expected_post_print_status}  ${s.title}`);
  }
}

function renderReplayFrame(
  scenarioId: string,
  tSec: number,
  frame: CompactPairResponse | PairDetailResponse,
  out: (line: string) => void,
): void {
  if ('live_state' in frame) {
    out(`Replay ${scenarioId} (t=${tSec}s)  |  ${frame.display}  |  ${frame.live_state.status}`);
    out(`  Prop-Firm Safe : ${frame.live_state.prop_safe_to_trade ? 'YES' : 'NO'}`);
    out(`  Raw ECN Safe   : ${frame.live_state.safe_to_trade ? 'YES' : 'NO'}`);
    out(`  Headline       : ${frame.agent_guidance.trader_headline}`);
    if (frame.live_state.veto_reason) {
      out(`  VETO Reason    : ${frame.live_state.veto_reason} (${formatCountdown(frame.live_state.veto_remaining_sec)})`);
    }
    return;
  }
  out(`Replay ${scenarioId} (t=${tSec}s)  |  ${frame.symbol}  |  ${frame.status}`);
  out(`  Direction Bias : ${frame.direction_bias}`);
  out(`  Prop-Firm Safe : ${frame.prop_safe_to_trade ? 'YES' : 'NO'}  |  Raw Safe: ${frame.safe_to_trade ? 'YES' : 'NO'}  |  Stale: ${frame.stale ? 'YES' : 'NO'}`);
  if (frame.veto_reason) {
    out(`  VETO Reason    : ${frame.veto_reason} (${formatCountdown(frame.veto_remaining_sec)})`);
  }
  if (frame.prop_wait_sec > 0) {
    out(`  Prop Wait      : ${formatCountdown(frame.prop_wait_sec)}`);
  }
}

function renderDoctor(report: DoctorReport, out: (line: string) => void): void {
  const badge = report.exit_code === 0 ? 'HEALTHY' : report.exit_code === 2 ? 'BLOCKED / VETO' : 'UNHEALTHY';
  out(`ForexNewsRadar Doctor  |  ${badge}  |  ${report.base_url}`);
  out('-'.repeat(78));
  for (const check of report.checks) {
    const icon = check.status === 'pass' ? '[PASS]' : check.status === 'blocked' ? '[HOLD]' : '[FAIL]';
    out(`${icon} ${check.name.padEnd(28)} ${String(check.latency_ms).padStart(4)}ms  ${JSON.stringify(check.detail)}`);
  }
  if (report.trial_handoff) {
    out(`Hint: ${report.trial_handoff}`);
  }
}

function renderPair(detail: PairDetailResponse, out: (line: string) => void): void {
  const live = detail.live_state;
  const g = detail.agent_guidance;
  const gate = live.safe_to_trade
    ? 'SAFE TO TRADE'
    : `DO NOT TRADE (${live.veto_reason || live.status})`;
  out(`${detail.display} (${detail.name})  |  ${g.trader_headline}`);
  out(`  Gate           : ${gate}  (Prop Safe: ${live.prop_safe_to_trade ? 'YES' : 'NO'})`);
  if (g.explanation) out(`  Summary        : ${g.explanation}`);
  if (detail.next_event) {
    const ev = detail.next_event;
    out(`  Next Event     : ${ev.currency} ${ev.title} (in ${formatCountdown(ev.starts_in_sec)})`);
  }
  if (detail.recent_releases.length > 0) {
    out('  Recent Prints  :');
    for (const rel of detail.recent_releases.slice(0, 3)) {
      out(
        `    - [${rel.lifecycle || 'SETTLED'}] ${rel.currency} ${rel.title} (Actual ${rel.actual ?? '-'} vs Fcst ${rel.forecast ?? '-'}) -> ${rel.pair_impact?.status ?? 'CLEAR'}`,
      );
    }
  }
}

function renderBoard(boardRes: BoardResponse, out: (line: string) => void): void {
  const auth = boardRes.auth;
  const mode = auth.authenticated
    ? `Key ${auth.token_prefix ?? ''} (${auth.unlocked_count}/${auth.total_pairs} unlocked)`
    : 'Keyless EUR/USD Mode (1/18 unlocked; 17 Pro pairs locked)';
  out(`ForexNewsRadar 18-Pair Desk  |  ${mode}`);
  out('-'.repeat(78));
  out(
    `${'PAIR'.padEnd(10)} ${'GROUP'.padEnd(9)} ${'ACCESS'.padEnd(9)} ${'VERDICT'.padEnd(16)} NEXT / UNLOCK`,
  );
  out('-'.repeat(78));
  for (const row of boardRes.data) {
    if (row.unlocked && row.live) {
      const access = row.tier === 'free' ? 'FREE' : 'LIVE';
      const verdict = `${row.live.status} (${row.live.prop_safe_to_trade ? 'SAFE' : 'HOLD'})`;
      const info = row.live.next_event
        ? `Next: ${row.live.next_event.currency} ${row.live.next_event.title} (${formatCountdown(row.live.next_event_sec)})`
        : `Next: ${formatCountdown(row.live.next_event_sec)}`;
      out(
        `${row.display.padEnd(10)} ${row.group.padEnd(9)} ${access.padEnd(9)} ${verdict.padEnd(16)} ${info}`,
      );
    } else {
      const info = row.unlock_url ?? `https://forexnewsradar.com/?unlock=${row.symbol}`;
      out(
        `${row.display.padEnd(10)} ${row.group.padEnd(9)} ${'LOCKED'.padEnd(9)} ${'PRO ($9/$29)'.padEnd(16)} ${info}`,
      );
    }
  }
}

function renderFeed(feedRes: MacroFeedResponse, out: (line: string) => void): void {
  out(
    `ForexNewsRadar Macro Feed  |  Active Shields: ${feedRes.active_vetoes.length}  |  Upcoming: ${feedRes.upcoming_events.length}`,
  );
  if (feedRes.scope_notice) out(`  Notice: ${feedRes.scope_notice}`);
  if (feedRes.active_vetoes.length > 0) {
    out('  Active Shields :');
    for (const v of feedRes.active_vetoes.slice(0, 5)) {
      out(`    - ${v.symbol}: ${v.status} (${v.veto_reason || 'HOLD'})`);
    }
  }
  if (feedRes.upcoming_events.length > 0) {
    out('  Upcoming       :');
    for (const ev of feedRes.upcoming_events.slice(0, 5)) {
      out(`    - ${ev.currency} ${ev.title} (in ${formatCountdown(ev.starts_in_sec)})`);
    }
  }
  if (feedRes.releases.length > 0) {
    out('  Recent Prints  :');
    for (const rel of feedRes.releases.slice(0, 5)) {
      out(
        `    - ${rel.currency} ${rel.title} (Actual ${rel.actual ?? '-'} vs Fcst ${rel.forecast ?? '-'})`,
      );
    }
  }
}

function renderMe(meRes: MeResponse, out: (line: string) => void): void {
  out(
    `Authenticated : ${meRes.authenticated ? `YES (${meRes.token_prefix ?? ''})` : 'NO (Keyless EUR/USD mode)'}`,
  );
  out(`Tier          : ${meRes.tier} (${meRes.plan_id})`);
  out(
    `Unlocked Pairs: ${meRes.unlocked_count}/${meRes.total_pairs} (${meRes.unlocked_pairs.join(', ')})`,
  );
  out(`Rate Limit    : ${meRes.rate_limit.remaining}/${meRes.rate_limit.limit_per_minute} req/min`);
  if (meRes.expires_at) out(`Expires At    : ${meRes.expires_at}`);
}

interface ParsedCliArgs {
  help: boolean;
  version: boolean;
  json: boolean;
  text: boolean;
  noProp: boolean;
  full: boolean;
  apiKey?: string;
  currency?: string;
  symbolOpt?: string;
  filter?: string;
  limit?: number;
  tSec?: number;
  positionals: string[];
}

function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const out: ParsedCliArgs = {
    help: false,
    version: false,
    json: false,
    text: false,
    noProp: false,
    full: false,
    positionals: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '-h' || arg === '--help') {
      out.help = true;
    } else if (arg === '-v' || arg === '--version') {
      out.version = true;
    } else if (arg === '--json') {
      out.json = true;
    } else if (arg === '--text' || arg === '--pretty') {
      out.text = true;
    } else if (arg === '--no-prop') {
      out.noProp = true;
    } else if (arg === '--full') {
      out.full = true;
    } else if (arg === '--api-key' && i + 1 < argv.length) {
      out.apiKey = argv[++i];
    } else if (arg.startsWith('--api-key=')) {
      out.apiKey = arg.slice('--api-key='.length);
    } else if (arg === '--currency' && i + 1 < argv.length) {
      out.currency = argv[++i];
    } else if (arg.startsWith('--currency=')) {
      out.currency = arg.slice('--currency='.length);
    } else if (arg === '--symbol' && i + 1 < argv.length) {
      out.symbolOpt = argv[++i];
    } else if (arg.startsWith('--symbol=')) {
      out.symbolOpt = arg.slice('--symbol='.length);
    } else if (arg === '--filter' && i + 1 < argv.length) {
      out.filter = argv[++i];
    } else if (arg.startsWith('--filter=')) {
      out.filter = arg.slice('--filter='.length);
    } else if (arg === '--limit' && i + 1 < argv.length) {
      const n = Number.parseInt(argv[++i]!, 10);
      if (Number.isFinite(n)) out.limit = n;
    } else if (arg.startsWith('--limit=')) {
      const n = Number.parseInt(arg.slice('--limit='.length), 10);
      if (Number.isFinite(n)) out.limit = n;
    } else if (arg === '--t' && i + 1 < argv.length) {
      const n = Number.parseInt(argv[++i]!, 10);
      if (Number.isFinite(n)) out.tSec = n;
    } else if (arg.startsWith('--t=')) {
      const n = Number.parseInt(arg.slice('--t='.length), 10);
      if (Number.isFinite(n)) out.tSec = n;
    } else if (!arg.startsWith('-')) {
      out.positionals.push(arg);
    }
  }
  return out;
}

async function runDoctorCommand(
  client: ForexNewsRadarClient,
  targetSymbol: string | undefined,
): Promise<DoctorReport> {
  const checks: DoctorCheckItem[] = [];
  let hasError = false;
  let hasBlocked = false;
  let lockedDetected = !client.hasApiKey;

  // 1. Live keyless EURUSD gate check
  {
    const t0 = Date.now();
    try {
      const eur = await client.check('EURUSD', { compact: true, propAccount: true });
      const latency = Math.max(0, Date.now() - t0);
      const isPass = eur.ok && !eur.stale && eur.isPropSafe;
      const status = eur.ok && !eur.stale ? (eur.isPropSafe ? 'pass' : 'blocked') : 'blocked';
      if (status === 'blocked') hasBlocked = true;
      checks.push({
        name: 'live_eurusd_gate',
        ok: isPass,
        status,
        latency_ms: latency,
        detail: {
          symbol: eur.symbol,
          status: eur.status,
          prop_safe_to_trade: eur.prop_safe_to_trade,
          safe_to_trade: eur.safe_to_trade,
          stale: eur.stale,
          direction_bias: eur.direction_bias,
          veto_reason: eur.veto_reason,
          wait_seconds: eur.wait_seconds,
        },
      });
    } catch (err: unknown) {
      hasError = true;
      checks.push({
        name: 'live_eurusd_gate',
        ok: false,
        status: 'fail',
        latency_ms: Math.max(0, Date.now() - t0),
        detail: { error: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  // 2. Deterministic XAUUSD CPI whipsaw replay invariant check (t=25)
  {
    const t0 = Date.now();
    try {
      const frame = await client.replay('xauusd-us-cpi-whipsaw', {
        t: 25,
        symbol: 'XAUUSD',
        compact: true,
      });
      const latency = Math.max(0, Date.now() - t0);
      const invariantOk =
        frame.ok === true &&
        frame.symbol === 'XAUUSD' &&
        frame.status === 'VETO' &&
        frame.veto_reason === 'Whipsaw' &&
        frame.prop_safe_to_trade === false &&
        frame.safe_to_trade === false;
      if (!invariantOk) hasError = true;
      checks.push({
        name: 'replay_xauusd_cpi_whipsaw',
        ok: invariantOk,
        status: invariantOk ? 'pass' : 'fail',
        latency_ms: latency,
        detail: {
          scenario: 'xauusd-us-cpi-whipsaw',
          t: 25,
          symbol: frame.symbol,
          status: frame.status,
          veto_reason: frame.veto_reason,
          prop_safe_to_trade: frame.prop_safe_to_trade,
          veto_remaining_sec: frame.veto_remaining_sec,
        },
      });
    } catch (err: unknown) {
      hasError = true;
      checks.push({
        name: 'replay_xauusd_cpi_whipsaw',
        ok: false,
        status: 'fail',
        latency_ms: Math.max(0, Date.now() - t0),
        detail: { error: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  // 3. Ed25519 JWKS reachability
  {
    const t0 = Date.now();
    try {
      const jwks = await client.jwks();
      const latency = Math.max(0, Date.now() - t0);
      const keys = Array.isArray(jwks.keys) ? jwks.keys : null;
      const edKeys = keys
        ? keys.filter((k) => k && k.kty === 'OKP' && k.crv === 'Ed25519' && typeof k.x === 'string')
        : [];
      const reachable = keys !== null;
      if (!reachable) hasError = true;
      checks.push({
        name: 'ed25519_jwks_reachability',
        ok: reachable,
        status: reachable ? 'pass' : 'fail',
        latency_ms: latency,
        detail: {
          jwks_url: `${client.baseUrl}/.well-known/jwks.json`,
          keys_count: keys ? keys.length : 0,
          ed25519_keys: edKeys.length,
          kids: edKeys.map((k) => k.kid ?? null),
        },
      });
    } catch (err: unknown) {
      hasError = true;
      checks.push({
        name: 'ed25519_jwks_reachability',
        ok: false,
        status: 'fail',
        latency_ms: Math.max(0, Date.now() - t0),
        detail: { error: err instanceof Error ? err.message : String(err) },
      });
    }
  }

  // 4. Optional target symbol check (e.g. `forexnewsradar doctor XAUUSD` or `xyz:GOLD`)
  if (targetSymbol && targetSymbol.trim().toUpperCase() !== 'EURUSD') {
    const t0 = Date.now();
    try {
      const target = await client.check(targetSymbol, { compact: true, propAccount: true });
      const latency = Math.max(0, Date.now() - t0);
      const isPass = target.ok && !target.stale && target.isPropSafe;
      if (!isPass) hasBlocked = true;
      checks.push({
        name: `target_gate_${target.symbol.toLowerCase()}`,
        ok: isPass,
        status: isPass ? 'pass' : 'blocked',
        latency_ms: latency,
        detail: {
          requested: targetSymbol,
          symbol: target.symbol,
          status: target.status,
          prop_safe_to_trade: target.prop_safe_to_trade,
          veto_reason: target.veto_reason,
        },
      });
    } catch (err: unknown) {
      const latency = Math.max(0, Date.now() - t0);
      if (err instanceof PairLockedError) {
        hasBlocked = true;
        lockedDetected = true;
        checks.push({
          name: `target_gate_${err.symbol.toLowerCase()}`,
          ok: false,
          status: 'blocked',
          latency_ms: latency,
          detail: {
            requested: targetSymbol,
            symbol: err.symbol,
            locked: true,
            http_status: 402,
            trial_url: err.trialUrl,
          },
        });
      } else {
        hasError = true;
        checks.push({
          name: 'target_gate',
          ok: false,
          status: 'fail',
          latency_ms: latency,
          detail: {
            requested: targetSymbol,
            error: err instanceof Error ? err.message : String(err),
          },
        });
      }
    }
  }

  const exitCode: 0 | 1 | 2 = hasError ? 1 : hasBlocked ? 2 : 0;
  return {
    ok: !hasError,
    healthy: exitCode === 0,
    exit_code: exitCode,
    base_url: client.baseUrl,
    authenticated: client.hasApiKey,
    checks,
    trial_handoff: lockedDetected ? DEFAULT_TRIAL_HANDOFF : null,
  };
}

/**
 * Executes the ForexNewsRadar CLI and returns a deterministic exit code.
 */
export async function runCli(
  argv: readonly string[],
  io?: CliIO,
): Promise<number> {
  const effectiveIo: CliIO = io ?? {
    stdout: (line: string) => {
      console.log(line);
    },
    stderr: (line: string) => {
      console.error(line);
    },
    isTty: Boolean((globalThis as { process?: { stdout?: { isTTY?: boolean } } }).process?.stdout?.isTTY),
  };

  const parsed = parseCliArgs(argv);
  const isTty = effectiveIo.isTty ?? true;
  const useJson = parsed.json || (!parsed.text && !isTty);

  if (parsed.version) {
    effectiveIo.stdout(useJson ? JSON.stringify({ version: SDK_VERSION }) : SDK_VERSION);
    return 0;
  }
  if (parsed.help || parsed.positionals.length === 0) {
    effectiveIo.stdout(HELP_TEXT);
    return 0;
  }

  const cmd = parsed.positionals[0]!.toLowerCase();
  const positionalArg = parsed.positionals[1];
  const envApiKey =
    parsed.apiKey !== undefined
      ? parsed.apiKey
      : effectiveIo.env !== undefined
        ? (effectiveIo.env.FNR_API_KEY ?? null)
        : undefined;

  const client = new ForexNewsRadarClient({
    apiKey: envApiKey,
    baseUrl: effectiveIo.baseUrl,
    fetch: effectiveIo.fetch,
  });

  try {
    if (cmd === 'doctor') {
      const targetSym = positionalArg ?? parsed.symbolOpt;
      const report = await runDoctorCommand(client, targetSym);
      if (useJson) {
        effectiveIo.stdout(JSON.stringify(report, null, 2));
      } else {
        renderDoctor(report, effectiveIo.stdout);
      }
      return report.exit_code;
    }

    if (cmd === 'check') {
      const symbol = positionalArg ?? parsed.symbolOpt ?? 'EURUSD';
      const propAccount = !parsed.noProp;
      const verdict = await client.check(symbol, {
        compact: !parsed.full,
        propAccount,
      });
      if (useJson) {
        effectiveIo.stdout(JSON.stringify(verdict, null, 2));
      } else {
        renderCheck(verdict, effectiveIo.stdout);
      }
      return verdict.isSafe ? 0 : 2;
    }

    if (cmd === 'batch') {
      const rawList = parsed.positionals
        .slice(1)
        .flatMap((token) => token.split(','))
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (rawList.length === 0) {
        const msg = 'batch requires a comma-separated list of symbols (e.g. forexnewsradar batch EURUSD,XAUUSD,xyz:GOLD).';
        if (useJson) {
          effectiveIo.stdout(JSON.stringify({ ok: false, error: 'missing_symbols', message: msg }, null, 2));
        } else {
          effectiveIo.stderr(`[ERROR] ${msg}`);
        }
        return 1;
      }
      const batchRes = await client.checkBatch(rawList, { propAccount: !parsed.noProp });
      if (useJson) {
        effectiveIo.stdout(JSON.stringify(batchRes, null, 2));
      } else {
        renderBatch(batchRes, effectiveIo.stdout);
      }
      return batchRes.all_safe ? 0 : 2;
    }

    if (cmd === 'replay') {
      const scenarioId = positionalArg;
      if (!scenarioId || scenarioId === 'list' || scenarioId === 'scenarios') {
        const catalog = await client.replayScenarios();
        if (useJson) {
          effectiveIo.stdout(JSON.stringify(catalog, null, 2));
        } else {
          renderReplayCatalog(catalog, effectiveIo.stdout);
        }
        return 0;
      }
      const tSec = parsed.tSec ?? 25;
      const frame = parsed.full
        ? await client.replay(scenarioId, { t: tSec, symbol: parsed.symbolOpt, compact: false })
        : await client.replay(scenarioId, { t: tSec, symbol: parsed.symbolOpt, compact: true });
      if (useJson) {
        effectiveIo.stdout(JSON.stringify(frame, null, 2));
      } else {
        renderReplayFrame(scenarioId, tSec, frame, effectiveIo.stdout);
      }
      const isSafe =
        'live_state' in frame
          ? !frame.radar_health.stale &&
            (parsed.noProp ? frame.live_state.safe_to_trade : frame.live_state.prop_safe_to_trade)
          : !frame.stale && (parsed.noProp ? frame.safe_to_trade : frame.prop_safe_to_trade);
      return isSafe ? 0 : 2;
    }

    if (cmd === 'pair') {
      const symbol = positionalArg ?? parsed.symbolOpt ?? 'EURUSD';
      const detail = await client.pair(symbol);
      if (useJson) {
        effectiveIo.stdout(JSON.stringify(detail, null, 2));
      } else {
        renderPair(detail, effectiveIo.stdout);
      }
      return 0;
    }

    if (cmd === 'board' || cmd === 'pairs') {
      const validFilters = new Set([
        'all',
        'unlocked',
        'active_signals',
        'Metals',
        'USD',
        'EUR',
        'JPY',
        'GBP',
      ]);
      const filter =
        parsed.filter && validFilters.has(parsed.filter)
          ? (parsed.filter as
              | 'all'
              | 'unlocked'
              | 'active_signals'
              | 'Metals'
              | 'USD'
              | 'EUR'
              | 'JPY'
              | 'GBP')
          : undefined;
      const boardRes = await client.board({ compact: !parsed.full, filter });
      if (useJson) {
        effectiveIo.stdout(JSON.stringify(boardRes, null, 2));
      } else {
        renderBoard(boardRes, effectiveIo.stdout);
      }
      return 0;
    }

    if (cmd === 'feed') {
      const feedRes = await client.feed({
        currency: parsed.currency,
        symbol: parsed.symbolOpt ?? positionalArg,
        limit: parsed.limit ?? 8,
      });
      if (useJson) {
        effectiveIo.stdout(JSON.stringify(feedRes, null, 2));
      } else {
        renderFeed(feedRes, effectiveIo.stdout);
      }
      return 0;
    }

    if (cmd === 'me' || cmd === 'status') {
      const meRes = await client.me();
      if (useJson) {
        effectiveIo.stdout(JSON.stringify(meRes, null, 2));
      } else {
        renderMe(meRes, effectiveIo.stdout);
      }
      return 0;
    }

    const msg = `Unknown command "${cmd}". Run "forexnewsradar --help" for usage.`;
    if (useJson) {
      effectiveIo.stdout(JSON.stringify({ ok: false, error: 'unknown_command', message: msg }, null, 2));
    } else {
      effectiveIo.stderr(`[ERROR] ${msg}`);
    }
    return 1;
  } catch (err: unknown) {
    if (err instanceof PairLockedError) {
      if (useJson) {
        effectiveIo.stdout(
          JSON.stringify(
            {
              ok: false,
              locked: true,
              safe_to_trade: false,
              prop_safe_to_trade: false,
              error: 'pair_locked',
              symbol: err.symbol,
              display: err.display,
              trial_url: err.trialUrl,
              trial_handoff: DEFAULT_TRIAL_HANDOFF,
              unlock_url: err.unlockUrl,
              auth_hint: err.authHint,
              message: err.message,
            },
            null,
            2,
          ),
        );
      } else {
        effectiveIo.stderr(`[LOCKED] ${err.symbol} requires an active FNR_API_KEY`);
        effectiveIo.stderr(`  ${DEFAULT_TRIAL_HANDOFF}`);
        effectiveIo.stderr(
          `  Unlock directly ($${err.singlePriceUsd}/30d pair · $${err.all18PriceUsd}/30d all 18): ${err.unlockUrl}`,
        );
        effectiveIo.stderr(`  ${err.authHint}`);
      }
      return 2;
    }

    if (err instanceof TokenExpiredError) {
      if (useJson) {
        effectiveIo.stdout(
          JSON.stringify(
            {
              ok: false,
              error: err.errorCode,
              renewal_url: err.renewalUrl,
              hint: err.renewalHint,
              message: err.message,
            },
            null,
            2,
          ),
        );
      } else {
        effectiveIo.stderr(`[AUTH ERROR] ${err.message}`);
      }
      return 1;
    }

    if (err instanceof RateLimitError) {
      if (useJson) {
        effectiveIo.stdout(
          JSON.stringify(
            {
              ok: false,
              error: 'rate_limited',
              retry_after_sec: err.retryAfterSec,
              message: err.message,
            },
            null,
            2,
          ),
        );
      } else {
        effectiveIo.stderr(`[RATE LIMIT] ${err.message}`);
      }
      return 1;
    }

    const errorCode = err instanceof ForexNewsRadarError ? err.errorCode : 'unexpected_error';
    const message = err instanceof Error ? err.message : String(err);
    if (useJson) {
      effectiveIo.stdout(JSON.stringify({ ok: false, error: errorCode, message }, null, 2));
    } else {
      effectiveIo.stderr(`[ERROR] ${message}`);
    }
    return 1;
  }
}
