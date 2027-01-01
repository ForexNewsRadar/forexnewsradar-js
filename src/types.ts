/**
 * Strict TypeScript types matching the live ForexNewsRadar REST v4 + Wave 6A schemas.
 */

export type PairStatus = 'CLEAR' | 'PRE_NEWS' | 'BUY' | 'SELL' | 'VETO';
export type DirectionBias = 'BUY' | 'SELL' | 'NEUTRAL';
export type ImpulseStrength = 'weak' | 'normal' | 'strong' | 'extreme';
export type DriftPhase = 'FRESH' | 'ACTIVE_DRIFT' | 'LATE_DRIFT';
export type PropHoldPhase = 'PRE_NEWS' | 'POST_NEWS';
export type ReleaseLifecycle = 'ACTIVE' | 'SETTLED';
export type EventTier = 'high' | 'medium' | 'low';
export type AccessTier = 'free' | 'pro';
export type MacroCurrency = 'USD' | 'EUR' | 'GBP' | 'JPY' | 'AUD' | 'CAD' | 'CHF' | 'NZD';
export type BoardFilter =
  | 'all'
  | 'unlocked'
  | 'active_signals'
  | 'Metals'
  | 'USD'
  | 'EUR'
  | 'JPY'
  | 'GBP';

export type RecommendedAction =
  | 'CLEAR_NORMAL_SETUP'
  | 'PROP_HOLD_WAIT'
  | 'STAND_ASIDE_PRE_NEWS'
  | 'STAND_ASIDE_FEED_STALE'
  | 'STAND_ASIDE'
  | 'DIRECTIONAL_BUY_BIAS'
  | 'DIRECTIONAL_SELL_BIAS';

export interface RadarHealth {
  synced_live: boolean;
  mode: 'live' | 'stale' | 'standby';
  last_heartbeat_at: string | null;
  heartbeat_age_sec: number | null;
  stale: boolean;
}

export interface UpcomingCatalyst {
  event_id: string;
  currency: string;
  title: string;
  tier: EventTier | string;
  scheduled_at: string;
  forecast: string | null;
  previous: string | null;
  starts_in_sec: number | null;
  pre_veto_minutes: number;
  post_veto_minutes: number;
}

export interface AgentGuidance {
  safe_to_trade: boolean;
  prop_safe_to_trade: boolean;
  recommended_action: RecommendedAction | string;
  trader_headline: string;
  reason_code: string;
  drift_phase?: DriftPhase | null;
  wait_seconds: number;
  prop_wait_seconds: number;
  explanation: string;
}

export interface LiveState {
  status: PairStatus;
  strength: ImpulseStrength | string;
  impulse_level: number;
  veto_active: boolean;
  veto_reason: string | null;
  veto_until: string | null;
  veto_remaining_sec: number;
  prop_window_remaining_sec: number;
  news_prop_window_remaining_sec?: number;
  prop_hold_phase?: PropHoldPhase | null;
  prop_window_until?: string | null;
  prop_wait_sec?: number;
  next_event_sec?: number | null;
  signal_age_sec: number | null;
  signal_expires_at: string | null;
  drift_phase: DriftPhase | null;
  safe_to_trade: boolean;
  prop_safe_to_trade: boolean;
  trigger_event: string | null;
  updated_at: string | null;
}

export interface PairImpact {
  status: PairStatus | string;
  strength: ImpulseStrength | string;
  veto_reason?: string | null;
  veto_until?: string | null;
  note?: string | null;
}

export interface PairRelease {
  event_id: string;
  is_sample?: boolean;
  released_at: string;
  age_seconds?: number | null;
  is_active_now?: boolean;
  lifecycle?: ReleaseLifecycle | string;
  currency: string;
  title: string;
  tier?: EventTier | string;
  actual: string | null;
  forecast: string | null;
  previous: string | null;
  surprise_z: number | null;
  impulse_strength?: ImpulseStrength | string;
  pair_impact?: PairImpact;
  impact_note?: string;
}

export interface ClosedTrade {
  trade_id: string;
  symbol?: string;
  status?: string;
  side: string;
  opened_at: string;
  closed_at: string | null;
  entry_price: number | null;
  exit_price: number | null;
  pnl_pips: number | null;
  pnl_pct: number | null;
  close_reason: string | null;
  impulse_tag?: string | null;
}

export interface StrategyActivity {
  execution_venue: string;
  open_positions: unknown[];
  recent_closed_trades: ClosedTrade[];
}

/**
 * Raw JSON payload from `GET /api/v1/pairs/:symbol?compact=1`.
 */
export interface CompactPairResponse {
  ok: boolean;
  symbol: string;
  status: PairStatus;
  prop_safe_to_trade: boolean;
  safe_to_trade: boolean;
  stale: boolean;
  direction_bias: DirectionBias;
  impulse_level: number;
  veto_remaining_sec: number;
  prop_wait_sec: number;
  next_event_sec: number | null;
  signal_age_sec: number | null;
  veto_reason: string | null;
  surprise_z: number | null;
  updated_at: string | null;
}

/**
 * Raw JSON payload from `GET /api/v1/pairs/:symbol`.
 */
export interface PairDetailResponse {
  ok: boolean;
  schema: string;
  generated_at: string;
  symbol: string;
  requested_symbol?: string;
  display: string;
  name: string;
  base: string;
  quote: string;
  group: string;
  tier: AccessTier;
  radar_health: RadarHealth;
  agent_guidance: AgentGuidance;
  live_state: LiveState;
  next_event: UpcomingCatalyst | null;
  recent_releases: PairRelease[];
  archive_examples?: PairRelease[];
  strategy_activity?: StrategyActivity;
}

/**
 * Normalized typed result returned by `client.check()`.
 * Preserves exact live REST fields plus ergonomic aliases and boolean helpers.
 */
export interface GateCheckResult {
  ok: boolean;
  symbol: string;
  /** Original caller input if it differed (e.g. `xyz:GOLD`, `EURUSD.pro`). */
  requested_symbol?: string;
  /** Canonical pair status from REST API (`CLEAR | PRE_NEWS | BUY | SELL | VETO`). */
  status: PairStatus;
  /** Alias for `status`. */
  state: PairStatus;
  prop_safe_to_trade: boolean;
  /** Alias for `prop_safe_to_trade`. */
  prop_safe: boolean;
  safe_to_trade: boolean;
  /** Effective trade gate decision honoring `propAccount`, staleness, and pre-news buffer. */
  allowed_to_open_trade: boolean;
  stale: boolean;
  direction_bias: DirectionBias;
  /** Alias for `direction_bias`. */
  direction: DirectionBias;
  impulse_level: number;
  veto_remaining_sec: number;
  prop_wait_sec: number;
  /** Seconds to wait before new entry (`propAccount ? max(veto, propWait) : veto`). */
  wait_seconds: number;
  next_event_sec: number | null;
  signal_age_sec: number | null;
  signal_expires_at: string | null;
  drift_phase: DriftPhase | null;
  veto_reason: string | null;
  surprise_z: number | null;
  updated_at: string | null;
  prop_account: boolean;
  fail_closed: boolean;
  locked: boolean;
  unlock_url: string | null;
  trial_url: string | null;
  error: string | null;
  /** Convenience boolean: true when feed is live and prop-firm safe to trade. */
  isPropSafe: boolean;
  /** Convenience boolean: true when `allowed_to_open_trade` is true. */
  isSafe: boolean;
  /** Convenience boolean: true when status is `CLEAR` and effective gate is open. */
  isClear: boolean;
  /** Convenience boolean: true when status is `BUY` or `SELL` and effective gate is open. */
  isDirectional: boolean;
  /** Convenience boolean: true when blocked, vetoed, or in pre-news window. */
  isVetoed: boolean;
  /** Present when called with `{ compact: false }`. */
  detail?: PairDetailResponse;
}

/**
 * Options for `client.checkBatch(symbols, opts)`.
 */
export interface BatchCheckOptions {
  /** When `true` (default), enforces prop-firm T-5m pre-news & 5m post-release windows. */
  propAccount?: boolean;
  /**
   * When `true`, catches HTTP 401/429 and network errors and returns a fail-closed
   * batch response with every requested symbol blocked instead of throwing.
   */
  failClosed?: boolean;
  /** Optional `If-None-Match` ETag header for 304 Not Modified conditional polling. */
  ifNoneMatch?: string;
}

/**
 * Normalized result returned by `client.checkBatch()`.
 */
export interface BatchGateResponse {
  ok: boolean;
  schema: string;
  generated_at: string | null;
  stale: boolean;
  prop_account: boolean;
  /** True when the server returned HTTP 304 Not Modified for `ifNoneMatch`. */
  not_modified: boolean;
  etag: string | null;
  requested_symbols: readonly string[];
  /** Normalized gate verdicts keyed by canonical symbol (e.g. `EURUSD`, `XAUUSD`). */
  results: Record<string, GateCheckResult>;
  /** Normalized gate verdicts keyed by each original caller input (e.g. `xyz:GOLD`). */
  by_requested: Record<string, GateCheckResult>;
  /** Ordered array of gate verdicts matching `requested_symbols`. */
  items: GateCheckResult[];
  /** Canonical symbols blocked due to missing entitlement (HTTP 402 / `pair_locked`). */
  locked: string[];
  /** Unrecognized non-canonical symbols rejected fail-closed. */
  unknown: string[];
  /** True only when `ok === true`, `!stale`, and every requested symbol is safe. */
  all_safe: boolean;
  /** Free 7-day trial URL surfaced when any requested pair is locked. */
  trial_url: string | null;
}

export type TensorEncoding = 'json' | 'f32le';

export type ActionMaskTuple = readonly [0 | 1, 0 | 1, 0 | 1, 0 | 1];

export interface TensorOptions {
  /**
   * Response encoding:
   * - `'json'` (default): returns structured `TensorResponse` with `observation[16]` and `action_mask[4]`
   * - `'f32le'`: requests raw 64-byte IEEE-754 little-endian binary payload and returns `Float32Array(16)`
   */
  encoding?: TensorEncoding;
  /** When `true` (default), computes action mask and safety flags for prop-firm mode. */
  propAccount?: boolean;
  /** Optional `If-None-Match` ETag header. */
  ifNoneMatch?: string;
}

/**
 * Structured Observation Tensor + Action Mask returned by `client.getTensor(symbol, { encoding: 'json' })`.
 */
export interface TensorResponse {
  ok: boolean;
  schema: string;
  symbol: string;
  requested_symbol?: string;
  dtype: 'float32';
  shape: readonly [16];
  observation: readonly number[];
  observation_labels: readonly string[];
  /** Active action mask (`prop_action_mask` when `propAccount: true`, else `ecn_action_mask`). */
  action_mask: ActionMaskTuple;
  prop_action_mask: ActionMaskTuple;
  ecn_action_mask: ActionMaskTuple;
  action_labels: readonly string[];
  status: PairStatus;
  prop_safe_to_trade: boolean;
  safe_to_trade: boolean;
  stale: boolean;
  direction_bias: DirectionBias;
  veto_reason: string | null;
  veto_remaining_sec: number;
  prop_wait_sec: number;
  updated_at: string | null;
  etag: string | null;
}

/**
 * Public Ed25519 JWK (`RFC 8037`).
 */
export interface Ed25519Jwk {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
  kid?: string;
  use?: string;
  alg?: string;
  nbf?: number;
  exp?: number;
}

export interface JwksResponse {
  keys: Ed25519Jwk[];
}

export interface ClearanceOptions {
  /** When `true` (default), requests strict prop-firm clearance (`prop_account=true`). */
  propAccount?: boolean;
  /** Optional SHA-256 / policy checksum binding the clearance ticket to a specific agent build. */
  agentChecksum?: string;
}

export interface ClearanceJwtHeader {
  alg: string;
  typ?: string;
  kid?: string;
  [key: string]: unknown;
}

export interface ClearanceClaims {
  ver?: string;
  iss?: string;
  sub?: string;
  aud?: string | readonly string[];
  jti?: string;
  iat?: number;
  nbf?: number;
  exp?: number;
  ttl_sec?: number;
  symbol: string;
  status: PairStatus | string;
  prop_account?: boolean;
  feed_healthy?: boolean;
  prop_safe_to_trade: boolean;
  safe_to_trade: boolean;
  allowed_to_open_trade?: boolean;
  allowed_actions?: readonly string[];
  prop_action_mask?: ActionMaskTuple;
  ecn_action_mask?: ActionMaskTuple;
  stale?: boolean;
  direction_bias?: DirectionBias | string;
  veto_reason?: string | null;
  veto_remaining_sec?: number;
  prop_wait_sec?: number;
  tlog_tree_size?: number;
  agent_checksum?: string | null;
  [key: string]: unknown;
}

/**
 * Short-TTL cryptographically signed Ed25519 clearance capability returned by
 * `GET /api/v1/clearance/:symbol`.
 */
export interface ClearanceResponse {
  ok: boolean;
  schema: string;
  symbol: string;
  requested_symbol?: string;
  /** Compact Ed25519 JWS (`alg: "EdDSA"`, `typ: "fnr-clearance+jwt"`) for offline verification. */
  clearance_jwt: string;
  /** Alias for `clearance_jwt`. */
  token: string;
  kid: string | null;
  alg: string;
  verify_alg: string;
  jwks_url: string;
  jwks_uri: string;
  issued_at: string | null;
  expires_at: string | null;
  ttl_sec: number | null;
  allowed_to_open_trade: boolean;
  allowed_actions: readonly string[];
  prop_safe_to_trade: boolean;
  safe_to_trade: boolean;
  stale: boolean;
  status: PairStatus;
  direction_bias: DirectionBias;
  veto_reason: string | null;
  tlog_tree_size: number | null;
  agent_checksum: string | null;
  payload: ClearanceClaims;
  claims: ClearanceClaims;
}

export interface VerifyClearanceJwtOptions {
  /** Override current UNIX timestamp in seconds (deterministic testing). */
  nowSec?: number;
  /** Allowed clock skew in seconds (default `5`). */
  clockSkewSec?: number;
  /** Expected canonical symbol (e.g. `'XAUUSD'` or `'xyz:GOLD'` which is normalized). */
  expectedSymbol?: string;
  /** Expected JWT issuer (`iss`). */
  expectedIssuer?: string;
  /** Expected agent checksum bound to `claims.agent_checksum`. */
  expectedAgentChecksum?: string;
  /** When `true`, requires `claims.prop_safe_to_trade === true` in addition to valid signature & TTL. */
  requirePropSafe?: boolean;
}

export interface ClearanceVerificationResult {
  valid: boolean;
  reason: string | null;
  kid: string | null;
  alg: string | null;
  header: ClearanceJwtHeader | null;
  payload: ClearanceClaims | null;
  expired: boolean;
  expiresAt: string | null;
  remainingSec: number | null;
  allowedToOpenTrade: boolean;
}

export interface ReplayScenarioSummary {
  id: string;
  category: 'historical_settled' | 'fault_injection' | string;
  fault_type: string | null;
  default_symbol: string;
  display: string;
  title: string;
  summary: string;
  settled_archive: boolean;
  released_at: string;
  currency: string;
  catalyst: string;
  expected_post_print_status: PairStatus | string;
  expected_veto_reason: string | null;
  replay_compact_url: string;
  replay_detail_url: string;
}

export interface ReplayCatalogResponse {
  ok: boolean;
  schema: string;
  mode: string;
  total_scenarios: number;
  historical_count: number;
  fault_injection_count: number;
  t_bounds: {
    default_sec: number;
    min_sec: number;
    max_sec: number;
  };
  timeline_checkpoints_sec: number[];
  supported_pairs: string[];
  scenarios: ReplayScenarioSummary[];
}

export interface ReplayOptions {
  /** Offset in seconds relative to release T0 (default `25`, bounds `[-7200, 86400]`). */
  t?: number;
  /** Optional symbol override (supports broker suffixes and HIP-3 `xyz:` aliases). */
  symbol?: string;
  /** When `true` (default), returns compact 15-key gate frame; `false` returns full detail + `replay_meta`. */
  compact?: boolean;
}

export interface DoctorCheckItem {
  name: string;
  ok: boolean;
  status: 'pass' | 'blocked' | 'fail';
  latency_ms: number;
  detail: Record<string, unknown>;
}

export interface DoctorReport {
  ok: boolean;
  healthy: boolean;
  exit_code: 0 | 1 | 2;
  base_url: string;
  authenticated: boolean;
  checks: DoctorCheckItem[];
  trial_handoff: string | null;
}

export interface BoardPairLive {
  status: PairStatus;
  strength: ImpulseStrength | string;
  impulse_level: number;
  veto_active: boolean;
  veto_reason: string | null;
  veto_until: string | null;
  veto_remaining_sec: number;
  prop_window_remaining_sec: number;
  news_prop_window_remaining_sec?: number;
  prop_hold_phase?: PropHoldPhase | null;
  prop_window_until?: string | null;
  prop_wait_sec: number;
  next_event_sec: number | null;
  signal_age_sec: number | null;
  signal_expires_at: string | null;
  drift_phase: DriftPhase | null;
  surprise_z?: number | null;
  trigger_event?: string | null;
  safe_to_trade: boolean;
  prop_safe_to_trade: boolean;
  next_event: UpcomingCatalyst | null;
  latest_release?: Record<string, unknown> | null;
  last_signal_release?: Record<string, unknown> | null;
  latest_trade?: ClosedTrade | null;
  updated_at?: string | null;
  recent_releases?: Record<string, unknown>[];
  recent_closed_trades?: ClosedTrade[];
}

export interface BoardPairRow {
  rank: number;
  symbol: string;
  display: string;
  name?: string;
  base?: string;
  quote?: string;
  group: string;
  tier: AccessTier;
  unlocked: boolean;
  seo_path?: string;
  endpoint?: string;
  next_event_sec?: number | null;
  next_event?: Partial<UpcomingCatalyst> | null;
  unlock_url?: string;
  pricing?: Record<string, number>;
  sample_preview?: Record<string, unknown>;
  live?: BoardPairLive;
}

export interface BoardAuthSummary {
  authenticated: boolean;
  token_prefix: string | null;
  plan_id: string;
  scopes: string[];
  unlocked_count: number;
  total_pairs: number;
  expires_at: string | null;
  active_devices: number | null;
  max_devices: number | null;
}

export interface BoardResponse {
  ok: boolean;
  schema: string;
  compact: boolean;
  generated_at: string;
  execution_venue: string;
  synced_live: boolean;
  radar_health: RadarHealth;
  portfolio_summary?: {
    recorded_at: string | null;
    execution_venue: string;
    active_pairs_count: number;
  };
  auth: BoardAuthSummary;
  plans?: Array<Record<string, unknown>>;
  billing?: { direct_usdt_enabled: boolean };
  applied_filter?: BoardFilter;
  returned_count?: number;
  data: BoardPairRow[];
}

export interface FeedActiveVeto {
  symbol: string;
  status: string;
  veto_reason: string | null;
  veto_until: string | null;
  remaining_sec: number;
  prop_window_remaining_sec: number;
  trigger: string | null;
}

export interface FeedMatrixRow {
  symbol: string;
  display: string;
  label: string;
  name: string;
  group: string;
  status: PairStatus;
  strength: ImpulseStrength | string;
  impulse_level: number;
  veto_reason: string | null;
  veto_until: string | null;
  veto_remaining_sec: number;
  prop_window_remaining_sec: number;
  news_prop_window_remaining_sec?: number;
  prop_hold_phase?: PropHoldPhase | null;
  prop_window_until: string | null;
  signal_age_sec: number | null;
  signal_expires_at: string | null;
  drift_phase: DriftPhase | null;
  source_event_id: string | null;
  source_title: string | null;
  updated_at: string | null;
  next_event: UpcomingCatalyst | null;
  safe_to_trade: boolean;
  prop_safe_to_trade: boolean;
}

export interface FeedRelease {
  event_id: string;
  released_at: string;
  age_seconds: number | null;
  is_active_now: boolean;
  lifecycle: ReleaseLifecycle | string;
  currency: string;
  title: string;
  tier: EventTier | string;
  actual: string | null;
  forecast: string | null;
  previous: string | null;
  surprise_z: number | null;
  impulse_strength: ImpulseStrength | string;
  veto_active: boolean;
  veto_reason: string | null;
  veto_until: string | null;
  impact_note: string;
  pair_matrix: Record<string, PairImpact>;
}

export interface MacroFeedResponse {
  ok: boolean;
  schema: string;
  generated_at: string;
  execution_venue: string;
  radar_health: RadarHealth;
  scope_notice?: string;
  subscription: {
    authenticated: boolean;
    tier: AccessTier;
    plan_id: string;
    scopes: string[];
    unlocked_pairs: string[];
    unlocked_count: number;
    locked_pairs_count: number;
    expires_at: string | null;
    expires_in_sec?: number;
    is_trial?: boolean;
    single_pair_url?: string;
    free_trial_url?: string;
    free_trial_days?: number;
    upgrade_url: string | null;
  };
  active_vetoes: FeedActiveVeto[];
  upcoming_events: UpcomingCatalyst[];
  pair_matrix: FeedMatrixRow[];
  releases: FeedRelease[];
}

export interface MeEntitlement {
  scope: string;
  expires_at: string | null;
}

export interface MeRateLimit {
  limit_per_minute: number;
  remaining: number;
  reset_in_sec: number;
  reset_at_epoch: number;
}

export interface MeResponse {
  ok: boolean;
  schema: string;
  generated_at: string;
  authenticated: boolean;
  tier: AccessTier;
  token_prefix: string | null;
  plan_id: string;
  scopes: string[];
  entitlements: MeEntitlement[];
  unlocked_pairs: string[];
  unlocked_count: number;
  locked_pairs_count: number;
  total_pairs: number;
  expires_at: string | null;
  expires_in_sec?: number;
  is_trial?: boolean;
  single_pair_url?: string;
  web_sessions: {
    active_devices: number | null;
    max_devices: number;
  };
  rate_limit: MeRateLimit;
  free_trial_url?: string;
  free_trial_days?: number;
  upgrade_url: string | null;
}

export interface X402Hint {
  protocol: string;
  version: number;
  network: string;
  asset: string;
  asset_contract: string;
  gate_url: string;
  telemetry_url: string;
  price_usdc: string;
  board_url: string;
  board_price_usdc: string;
  feed_url: string;
  feed_price_usdc: string;
  discovery_url: string;
  note: string;
}

export interface ForexNewsRadarClientOptions {
  /**
   * Optional FNR_API_KEY (`Authorization: Bearer <FNR_API_KEY>`).
   * Defaults to `process.env.FNR_API_KEY` (or `Deno.env.get('FNR_API_KEY')`).
   * Omit or pass `null` / `""` for keyless live `EUR/USD`.
   */
  apiKey?: string | null;
  /** Base origin (default: `"https://forexnewsradar.com"`). */
  baseUrl?: string;
  /** Request timeout in milliseconds (default: `8000`). */
  timeoutMs?: number;
  /** Custom User-Agent header (default: `"forexnewsradar-js/1.0.0"`). */
  userAgent?: string;
  /** Local prop-firm pre-news buffer in seconds (default: `300`). */
  minPreNewsBufferSec?: number;
  /** Optional custom fetch implementation (defaults to `globalThis.fetch`). */
  fetch?: typeof globalThis.fetch;
}

export interface CheckOptions {
  /** When `true` (default), requests `?compact=1`. Set `false` to fetch full pair telemetry. */
  compact?: boolean;
  /** When `true` (default), enforces prop-firm T-5m pre-news & 5m post-release windows. */
  propAccount?: boolean;
  /**
   * When `true`, catches HTTP 401/402/429 and network errors and returns a fail-closed
   * `GateCheckResult` (`isSafe = false`, `status = "VETO"`, `fail_closed = true`) instead of throwing.
   * Defaults to `false`.
   */
  failClosed?: boolean;
}

export interface PairOptions {
  /** When `false`, passes `?include_trades=0` to omit closed ECN trade history. */
  includeTrades?: boolean;
}

export interface BoardOptions {
  /** When `true` (default), requests `?compact=1` for lightweight board rows. */
  compact?: boolean;
  /** Optional board filter matching MCP `list_radar_pairs` filters. */
  filter?: BoardFilter;
}

export interface FeedParams {
  /** Optional ISO currency code (`USD`, `EUR`, `GBP`, `JPY`, `AUD`, `CAD`, `CHF`, `NZD`). */
  currency?: MacroCurrency | string;
  /** Optional instrument symbol (e.g. `EURUSD`, `XAUUSD`, `GOLD`, `xyz:GOLD`). */
  symbol?: string;
  /** Maximum recent historical releases (`0..50`, default `8`). */
  limit?: number;
}
