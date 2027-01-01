/**
 * Zero-dependency TypeScript / ESM client for ForexNewsRadar REST v4 + Wave 6A APIs.
 * Runs natively on Node.js 18+, Bun, Deno, and Cloudflare Workers.
 */

import {
  ForexNewsRadarError,
  NetworkError,
  PairLockedError,
  RateLimitError,
  TokenExpiredError,
} from './errors.ts';
import { isCanonicalPair, normalizeSymbol } from './symbols.ts';
import {
  ACTION_LABELS,
  OBSERVATION_LABELS,
  TENSOR_SCHEMA,
  buildObservationTensorFromCompact,
  decodeTensorF32Le,
} from './tensor.ts';
import type {
  ActionMaskTuple,
  BatchCheckOptions,
  BatchGateResponse,
  BoardFilter,
  BoardOptions,
  BoardPairRow,
  BoardResponse,
  CheckOptions,
  ClearanceClaims,
  ClearanceOptions,
  ClearanceResponse,
  CompactPairResponse,
  DirectionBias,
  DriftPhase,
  FeedParams,
  ForexNewsRadarClientOptions,
  GateCheckResult,
  JwksResponse,
  MacroFeedResponse,
  MeResponse,
  PairDetailResponse,
  PairOptions,
  PairStatus,
  ReplayCatalogResponse,
  ReplayOptions,
  TensorOptions,
  TensorResponse,
  X402Hint,
} from './types.ts';

export const SDK_VERSION: string = '1.0.0';
export const DEFAULT_BASE_URL: string = 'https://forexnewsradar.com';
export const DEFAULT_USER_AGENT: string = `forexnewsradar-js/${SDK_VERSION}`;
export const DEFAULT_TIMEOUT_MS: number = 8000;
export const DEFAULT_PRE_NEWS_BUFFER_SEC: number = 300;

interface RuntimeGlobalEnv {
  process?: {
    env?: Record<string, string | undefined>;
  };
  Deno?: {
    env?: {
      get?(key: string): string | undefined;
    };
  };
}

function readEnvApiKey(): string | undefined {
  const g = globalThis as unknown as RuntimeGlobalEnv;
  try {
    const nodeKey = g.process?.env?.FNR_API_KEY;
    if (typeof nodeKey === 'string' && nodeKey.trim().length > 0) {
      return nodeKey;
    }
  } catch {
    // Ignore restricted env access
  }
  try {
    const denoKey = g.Deno?.env?.get?.('FNR_API_KEY');
    if (typeof denoKey === 'string' && denoKey.trim().length > 0) {
      return denoKey;
    }
  } catch {
    // Deno throws NotCapable without --allow-env; stay keyless gracefully
  }
  return undefined;
}

function cleanApiKey(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  let cleaned = raw.trim();
  if (/^bearer\s+/i.test(cleaned)) {
    cleaned = cleaned.replace(/^bearer\s+/i, '').trim();
  }
  return cleaned.length > 0 ? cleaned : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asOptionalNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function asOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function normalizeStatus(value: unknown): PairStatus {
  const up = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (up === 'CLEAR' || up === 'PRE_NEWS' || up === 'BUY' || up === 'SELL' || up === 'VETO') {
    return up;
  }
  return 'VETO';
}

function normalizeDirection(value: unknown, status: PairStatus): DirectionBias {
  const up = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (up === 'BUY' || up === 'SELL' || up === 'NEUTRAL') return up;
  if (status === 'BUY' || status === 'SELL') return status;
  return 'NEUTRAL';
}

function computeDriftPhase(
  status: PairStatus,
  signalAgeSec: number | null,
  explicitPhase: unknown,
): DriftPhase | null {
  if (
    explicitPhase === 'FRESH' ||
    explicitPhase === 'ACTIVE_DRIFT' ||
    explicitPhase === 'LATE_DRIFT'
  ) {
    return explicitPhase;
  }
  if ((status !== 'BUY' && status !== 'SELL') || signalAgeSec === null || signalAgeSec < 0) {
    return null;
  }
  if (signalAgeSec <= 300) return 'FRESH';
  if (signalAgeSec <= 3600) return 'ACTIVE_DRIFT';
  return 'LATE_DRIFT';
}

function matchesBoardFilter(row: BoardPairRow, filter: BoardFilter, isStale: boolean): boolean {
  if (filter === 'all') return true;
  if (filter === 'unlocked') return Boolean(row.unlocked);
  if (filter === 'active_signals') {
    if (!row.unlocked) return false;
    if (isStale) return true;
    const status = row.live?.status ?? 'CLEAR';
    return status !== 'CLEAR' || row.live?.prop_safe_to_trade === false;
  }
  if (filter === 'Metals') {
    return row.group === 'Metals' || row.symbol === 'XAUUSD' || row.symbol === 'XAGUSD';
  }
  return row.symbol.toUpperCase().includes(filter.toUpperCase());
}

function parseRetryAfterHeader(headers: Headers): number | null {
  const raw = headers.get('retry-after');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, Math.ceil((parsedDate - Date.now()) / 1000));
  }
  return null;
}

function normalizeActionMask(raw: unknown): ActionMaskTuple {
  if (Array.isArray(raw) && raw.length === 4) {
    return [
      raw[0] ? 1 : 0,
      raw[1] ? 1 : 0,
      raw[2] ? 1 : 0,
      raw[3] ? 1 : 0,
    ];
  }
  return [1, 0, 0, 0];
}

function buildFailClosedResult(
  symbol: string,
  propAccount: boolean,
  error: unknown,
  requestedSymbol?: string,
): GateCheckResult {
  if (error instanceof PairLockedError) {
    return {
      ok: false,
      symbol: error.symbol,
      ...(requestedSymbol && requestedSymbol !== error.symbol
        ? { requested_symbol: requestedSymbol }
        : {}),
      status: 'VETO',
      state: 'VETO',
      prop_safe_to_trade: false,
      prop_safe: false,
      safe_to_trade: false,
      allowed_to_open_trade: false,
      stale: false,
      direction_bias: 'NEUTRAL',
      direction: 'NEUTRAL',
      impulse_level: 0,
      veto_remaining_sec: 0,
      prop_wait_sec: 0,
      wait_seconds: 0,
      next_event_sec: null,
      signal_age_sec: null,
      signal_expires_at: null,
      drift_phase: null,
      veto_reason: 'PAIR_LOCKED',
      surprise_z: null,
      updated_at: null,
      prop_account: propAccount,
      fail_closed: true,
      locked: true,
      unlock_url: error.unlockUrl,
      trial_url: error.trialUrl,
      error: error.message,
      isPropSafe: false,
      isSafe: false,
      isClear: false,
      isDirectional: false,
      isVetoed: true,
    };
  }

  let reason = 'FAIL_CLOSED_ERROR';
  let waitSec = 0;
  const errMsg = error instanceof Error ? error.message : String(error);

  if (error instanceof TokenExpiredError) {
    reason = error.isExpired ? 'TOKEN_EXPIRED' : 'INVALID_API_KEY';
  } else if (error instanceof RateLimitError) {
    reason = 'RATE_LIMITED';
    waitSec = error.retryAfterSec ?? 0;
  } else if (error instanceof ForexNewsRadarError) {
    reason = `FAIL_CLOSED_${error.errorCode.toUpperCase()}`;
  }

  return {
    ok: false,
    symbol,
    ...(requestedSymbol && requestedSymbol !== symbol
      ? { requested_symbol: requestedSymbol }
      : {}),
    status: 'VETO',
    state: 'VETO',
    prop_safe_to_trade: false,
    prop_safe: false,
    safe_to_trade: false,
    allowed_to_open_trade: false,
    stale: true,
    direction_bias: 'NEUTRAL',
    direction: 'NEUTRAL',
    impulse_level: 0,
    veto_remaining_sec: waitSec,
    prop_wait_sec: waitSec,
    wait_seconds: waitSec,
    next_event_sec: null,
    signal_age_sec: null,
    signal_expires_at: null,
    drift_phase: null,
    veto_reason: reason,
    surprise_z: null,
    updated_at: null,
    prop_account: propAccount,
    fail_closed: true,
    locked: false,
    unlock_url: null,
    trial_url: null,
    error: errMsg,
    isPropSafe: false,
    isSafe: false,
    isClear: false,
    isDirectional: false,
    isVetoed: true,
  };
}

/**
 * Zero-dependency client for the ForexNewsRadar REST v4 + Wave 6A API.
 *
 * `EUR/USD` works live with zero API key. Supply `apiKey` (or set `FNR_API_KEY`)
 * to access Gold (`XAUUSD` / `xyz:GOLD`), Silver (`XAGUSD` / `xyz:SILVER`),
 * and all 18 FX pairs at 240 req/min.
 */
export class ForexNewsRadarClient {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly userAgent: string;
  readonly minPreNewsBufferSec: number;

  readonly #apiKey: string | null;
  readonly #fetchImpl: typeof globalThis.fetch;

  constructor(options: ForexNewsRadarClientOptions = {}) {
    const resolvedKey = options.apiKey !== undefined ? options.apiKey : readEnvApiKey();
    this.#apiKey = cleanApiKey(resolvedKey);
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs =
      typeof options.timeoutMs === 'number' &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_TIMEOUT_MS;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.minPreNewsBufferSec =
      typeof options.minPreNewsBufferSec === 'number' &&
      Number.isFinite(options.minPreNewsBufferSec)
        ? Math.max(0, Math.floor(options.minPreNewsBufferSec))
        : DEFAULT_PRE_NEWS_BUFFER_SEC;
    this.#fetchImpl = options.fetch ?? globalThis.fetch;
  }

  /** True when an API key was provided or read from `FNR_API_KEY`. */
  get hasApiKey(): boolean {
    return this.#apiKey !== null;
  }

  /** Safe representation that never leaks the full `FNR_API_KEY`. */
  toString(): string {
    const masked = this.#apiKey
      ? this.#apiKey.length > 10
        ? `${this.#apiKey.slice(0, 10)}***`
        : '***'
      : 'none';
    return `ForexNewsRadarClient(apiKey=${masked}, baseUrl=${this.baseUrl})`;
  }

  toJSON(): { baseUrl: string; hasApiKey: boolean; timeoutMs: number } {
    return {
      baseUrl: this.baseUrl,
      hasApiKey: this.hasApiKey,
      timeoutMs: this.timeoutMs,
    };
  }

  #buildHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': this.userAgent,
      ...extra,
    };
    if (this.#apiKey) {
      headers.Authorization = `Bearer ${this.#apiKey}`;
    }
    return headers;
  }

  async #fetchRaw(
    path: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    if (typeof this.#fetchImpl !== 'function') {
      throw new NetworkError(
        'No global fetch implementation found. Pass a custom fetch option or upgrade to Node.js 18+.',
      );
    }

    const url = `${this.baseUrl}${path}`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer =
      controller !== null
        ? setTimeout(() => {
            controller.abort();
          }, this.timeoutMs)
        : null;

    try {
      return await this.#fetchImpl(url, {
        method: 'GET',
        headers: this.#buildHeaders(extraHeaders),
        signal: controller?.signal,
      });
    } catch (err: unknown) {
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
      throw new NetworkError(
        isAbort
          ? `Request timed out after ${this.timeoutMs}ms (${path}).`
          : `Network request failed (${path}): ${err instanceof Error ? err.message : String(err)}`,
        { timeout: isAbort, cause: err },
      );
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  #throwHttpError(res: Response, body: Record<string, unknown>, symbolHint?: string): never {
    if (res.status === 402) {
      const sym = asOptionalString(body.symbol) ?? symbolHint ?? 'PAIR';
      const singlePrice =
        asOptionalNumber(body.unlock_single_usd) ??
        asOptionalNumber(body.unlock_single_usdt) ??
        9;
      const all18Price =
        asOptionalNumber(body.unlock_all_18_usd) ??
        asOptionalNumber(body.unlock_all_18_usdt) ??
        29;
      const serverAuthNote = asOptionalString(body.auth_note);
      const authHint = serverAuthNote
        ? `${serverAuthNote} In JS/TS, pass new ForexNewsRadarClient({ apiKey }) or set FNR_API_KEY.`
        : 'Already have a trial, gift, or paid key? Pass Authorization: Bearer <FNR_API_KEY>, set FNR_API_KEY in env, or initialize new ForexNewsRadarClient({ apiKey }).';

      throw new PairLockedError({
        symbol: sym,
        display: asOptionalString(body.display) ?? sym,
        trialUrl: asOptionalString(body.free_trial_url) ?? `${this.baseUrl}/trial`,
        unlockUrl: asOptionalString(body.unlock_url) ?? `${this.baseUrl}/?unlock=${sym}`,
        unlockPairUrl:
          asOptionalString(body.unlock_pair_url) ??
          `${this.baseUrl}/?unlock=${sym}&scope=single`,
        unlockAllUrl:
          asOptionalString(body.unlock_all_url) ?? `${this.baseUrl}/?unlock=ALL`,
        authHint,
        singlePriceUsd: singlePrice,
        all18PriceUsd: all18Price,
        x402: isRecord(body.pay_per_call_x402)
          ? (body.pay_per_call_x402 as unknown as X402Hint)
          : null,
        payload: body,
      });
    }

    if (res.status === 401) {
      const errorCode = asOptionalString(body.error) ?? 'invalid_token';
      const upgradeUrl =
        asOptionalString(body.upgrade_url) ?? `${this.baseUrl}/?unlock=ALL&extend=1`;
      const singlePairUrl =
        asOptionalString(body.single_pair_url) ??
        `${this.baseUrl}/?unlock=XAUUSD&scope=single&extend=1`;
      const renewalUrl = asOptionalString(body.upgrade_url) ?? this.baseUrl;
      const renewalHint =
        asOptionalString(body.hint) ??
        `Renew or verify your FNR_API_KEY at ${renewalUrl}, or omit apiKey to query free live EUR/USD.`;
      throw new TokenExpiredError({
        message: asOptionalString(body.message) ?? undefined,
        errorCode,
        renewalUrl,
        upgradeUrl,
        singlePairUrl,
        renewalHint,
        isTrial: Boolean(body.is_trial),
        planId: asOptionalString(body.plan_id),
        tokenPrefix: asOptionalString(body.token_prefix),
        expiredAt: asOptionalString(body.expired_at),
        payload: body,
      });
    }

    if (res.status === 429) {
      const retryHeader = parseRetryAfterHeader(res.headers);
      const retryBody = asOptionalNumber(body.retry_after_sec);
      throw new RateLimitError({
        retryAfterSec: retryHeader ?? retryBody,
        limitPerMinute: asOptionalNumber(body.limit_per_minute),
        authenticated:
          typeof body.authenticated === 'boolean' ? body.authenticated : null,
        payload: body,
      });
    }

    const errorCode = asOptionalString(body.error) ?? `http_${res.status}`;
    const detailMsg =
      asOptionalString(body.message) ?? asOptionalString(body.hint) ?? res.statusText;
    throw new ForexNewsRadarError(
      `HTTP ${res.status} (${errorCode})${detailMsg ? `: ${detailMsg}` : ''}`,
      {
        statusCode: res.status,
        errorCode,
        payload: body,
      },
    );
  }

  async #requestJsonWithMeta<T>(
    path: string,
    symbolHint?: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<{ data: T | null; status: number; etag: string | null; headers: Headers }> {
    const res = await this.#fetchRaw(path, extraHeaders);
    const etag = res.headers.get('etag');

    if (res.status === 304) {
      return { data: null, status: 304, etag, headers: res.headers };
    }

    const rawText = await res.text();
    let parsed: unknown = null;
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch (err: unknown) {
        if (res.ok) {
          throw new NetworkError(`Invalid JSON response from ${path}.`, { cause: err });
        }
        parsed = { raw: rawText.slice(0, 500) };
      }
    }
    const body: Record<string, unknown> = isRecord(parsed) ? parsed : {};

    if (!res.ok) {
      this.#throwHttpError(res, body, symbolHint);
    }

    if (!isRecord(parsed)) {
      throw new NetworkError(`Unexpected non-object JSON payload from ${path}.`);
    }
    return { data: parsed as T, status: res.status, etag, headers: res.headers };
  }

  async #requestJson<T>(path: string, symbolHint?: string): Promise<T> {
    const { data } = await this.#requestJsonWithMeta<T>(path, symbolHint);
    if (data === null) {
      throw new NetworkError(`Unexpected empty 304 response from ${path}.`);
    }
    return data;
  }

  /**
   * Checks the pre-trade macro & prop-firm gate for one FX or Metals instrument.
   * Supports broker suffixes (`EURUSD.pro`, `XAUUSDm`, `GOLD`) and Hyperliquid HIP-3
   * aliases (`xyz:GOLD`, `xyz:SILVER`, `xyz:EURUSD`, `xyz:USDJPY`).
   */
  async check(symbol: string = 'EURUSD', options: CheckOptions = {}): Promise<GateCheckResult> {
    const compact = options.compact ?? true;
    const propAccount = options.propAccount ?? true;
    const failClosed = options.failClosed ?? false;
    const norm = normalizeSymbol(symbol);

    if (!norm) {
      const invalidErr = new ForexNewsRadarError(`Invalid instrument symbol: "${symbol}"`, {
        statusCode: 400,
        errorCode: 'invalid_symbol',
      });
      if (failClosed) return buildFailClosedResult('', propAccount, invalidErr, symbol);
      throw invalidErr;
    }

    try {
      if (compact) {
        const data = await this.#requestJson<CompactPairResponse>(
          `/api/v1/pairs/${encodeURIComponent(norm)}?compact=1`,
          norm,
        );
        return this.#normalizeCompactCheck(data, norm, propAccount, symbol);
      }

      const detail = await this.pair(norm);
      return this.#normalizeFullCheck(detail, propAccount, symbol);
    } catch (err: unknown) {
      if (failClosed) {
        return buildFailClosedResult(norm, propAccount, err, symbol);
      }
      throw err;
    }
  }

  /**
   * Checks multiple symbols in a single round-trip via `GET /api/v1/gate/batch?symbols=...`.
   * Normalizes broker suffixes and Hyperliquid HIP-3 aliases (`xyz:GOLD`, `xyz:EURUSD`, etc.),
   * supports conditional ETag/304 polling, and handles locked/unknown entries fail-closed.
   */
  async checkBatch(
    symbols: readonly string[],
    options: BatchCheckOptions = {},
  ): Promise<BatchGateResponse> {
    const propAccount = options.propAccount ?? true;
    const failClosed = options.failClosed ?? false;
    const requested = symbols.map((s) => String(s ?? '').trim()).filter((s) => s.length > 0);

    if (requested.length === 0) {
      throw new ForexNewsRadarError('checkBatch requires at least one symbol.', {
        statusCode: 400,
        errorCode: 'empty_symbols',
      });
    }

    const pairs = requested.map((raw) => ({ raw, norm: normalizeSymbol(raw) }));
    const uniqueCanon: string[] = [];
    const seen = new Set<string>();
    for (const p of pairs) {
      const key = p.norm || p.raw;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueCanon.push(key);
      }
    }

    const qs = new URLSearchParams();
    qs.set('symbols', uniqueCanon.join(','));
    if (!propAccount) qs.set('prop_account', 'false');

    const extraHeaders: Record<string, string> = {};
    if (options.ifNoneMatch) {
      extraHeaders['If-None-Match'] = options.ifNoneMatch;
    }

    try {
      const { data, status, etag } = await this.#requestJsonWithMeta<Record<string, unknown>>(
        `/api/v1/gate/batch?${qs.toString()}`,
        uniqueCanon[0],
        extraHeaders,
      );

      if (status === 304 || data === null) {
        return {
          ok: true,
          schema: 'forexnewsradar.gate_batch.v1',
          generated_at: null,
          stale: false,
          prop_account: propAccount,
          not_modified: true,
          etag,
          requested_symbols: requested,
          results: {},
          by_requested: {},
          items: [],
          locked: [],
          unknown: [],
          all_safe: false,
          trial_url: null,
        };
      }

      // Accept either map-shaped (`results` / `gates` object) or array-shaped (`items` / `pairs` / `results` array)
      const entryByCanon = new Map<string, Record<string, unknown>>();
      const ingestCollection = (col: unknown): void => {
        if (Array.isArray(col)) {
          for (const item of col) {
            if (isRecord(item)) {
              const k = normalizeSymbol(
                asOptionalString(item.symbol) ?? asOptionalString(item.requested_symbol) ?? '',
              );
              if (k) entryByCanon.set(k, item);
            }
          }
        } else if (isRecord(col)) {
          for (const [k, v] of Object.entries(col)) {
            if (isRecord(v)) {
              entryByCanon.set(normalizeSymbol(k) || k.toUpperCase(), v);
            }
          }
        }
      };

      ingestCollection(data.results);
      ingestCollection(data.gates);
      ingestCollection(data.pairs);
      ingestCollection(data.items);

      const results: Record<string, GateCheckResult> = {};
      const byRequested: Record<string, GateCheckResult> = {};
      const items: GateCheckResult[] = [];
      const lockedSet = new Set<string>();
      const unknownSet = new Set<string>();
      let trialUrl: string | null = asOptionalString(data.free_trial_url);

      for (const { raw, norm } of pairs) {
        const lookupKey = norm || raw.toUpperCase();
        const entry = entryByCanon.get(lookupKey);
        let verdict: GateCheckResult;

        if (!entry) {
          const unknownErr = new ForexNewsRadarError(`Unknown or missing pair in batch: "${raw}"`, {
            statusCode: 404,
            errorCode: 'unknown_pair',
          });
          verdict = buildFailClosedResult(lookupKey, propAccount, unknownErr, raw);
          unknownSet.add(raw);
        } else if (
          entry.locked === true ||
          entry.error === 'pair_locked' ||
          entry.status_code === 402 ||
          entry.http_status === 402
        ) {
          const lockedErr = new PairLockedError({
            symbol: asOptionalString(entry.symbol) ?? lookupKey,
            display: asOptionalString(entry.display) ?? lookupKey,
            trialUrl:
              asOptionalString(entry.trial_url) ??
              asOptionalString(entry.free_trial_url) ??
              `${this.baseUrl}/trial`,
            unlockUrl: asOptionalString(entry.unlock_url) ?? `${this.baseUrl}/?unlock=${lookupKey}`,
            payload: entry,
          });
          verdict = buildFailClosedResult(lookupKey, propAccount, lockedErr, raw);
          lockedSet.add(verdict.symbol);
          trialUrl = trialUrl ?? lockedErr.trialUrl;
        } else if (
          entry.error === 'unknown_pair' ||
          entry.status_code === 404 ||
          entry.http_status === 404 ||
          (!isCanonicalPair(lookupKey) && entry.ok === false)
        ) {
          const unknownErr = new ForexNewsRadarError(`Unknown pair: "${raw}"`, {
            statusCode: 404,
            errorCode: 'unknown_pair',
            payload: entry,
          });
          verdict = buildFailClosedResult(lookupKey, propAccount, unknownErr, raw);
          unknownSet.add(raw);
        } else {
          verdict = this.#normalizeCompactCheck(
            entry as unknown as CompactPairResponse,
            lookupKey,
            propAccount,
            raw,
          );
        }

        results[verdict.symbol] = verdict;
        byRequested[raw] = verdict;
        items.push(verdict);
      }

      const stale = data.stale === true || items.some((i) => i.stale);
      const allSafe = data.ok !== false && !stale && items.length > 0 && items.every((i) => i.isSafe);

      return {
        ok: data.ok !== false,
        schema: asOptionalString(data.schema) ?? 'forexnewsradar.gate_batch.v1',
        generated_at: asOptionalString(data.generated_at),
        stale,
        prop_account: propAccount,
        not_modified: false,
        etag,
        requested_symbols: requested,
        results,
        by_requested: byRequested,
        items,
        locked: [...lockedSet],
        unknown: [...unknownSet],
        all_safe: allSafe,
        trial_url: lockedSet.size > 0 ? (trialUrl ?? `${this.baseUrl}/trial`) : null,
      };
    } catch (err: unknown) {
      if (!failClosed) throw err;
      const results: Record<string, GateCheckResult> = {};
      const byRequested: Record<string, GateCheckResult> = {};
      const items: GateCheckResult[] = [];
      const lockedSet = new Set<string>();
      for (const { raw, norm } of pairs) {
        const fc = buildFailClosedResult(norm || raw, propAccount, err, raw);
        results[fc.symbol] = fc;
        byRequested[raw] = fc;
        items.push(fc);
        if (fc.locked) lockedSet.add(fc.symbol);
      }
      return {
        ok: false,
        schema: 'forexnewsradar.gate_batch.v1',
        generated_at: null,
        stale: true,
        prop_account: propAccount,
        not_modified: false,
        etag: null,
        requested_symbols: requested,
        results,
        by_requested: byRequested,
        items,
        locked: [...lockedSet],
        unknown: [],
        all_safe: false,
        trial_url: lockedSet.size > 0 ? `${this.baseUrl}/trial` : null,
      };
    }
  }

  /**
   * Fetches the model-agnostic 16-float Observation Tensor (`float32[16]`, schema `fnr.tensor.v1`)
   * and Gymnasium/PettingZoo action masks (`prop_action_mask`, `ecn_action_mask`) via
   * `GET /api/v1/tensor/:symbol`.
   * - `{ encoding: 'json' }` (default): returns typed `TensorResponse`.
   * - `{ encoding: 'f32le' }`: requests raw 64-byte little-endian binary tensor (`?encoding=f32le`)
   *   and decodes via `DataView` into `Float32Array(16)`.
   */
  async getTensor(
    symbol: string,
    options: TensorOptions & { encoding: 'f32le' },
  ): Promise<Float32Array>;
  async getTensor(
    symbol?: string,
    options?: TensorOptions & { encoding?: 'json' },
  ): Promise<TensorResponse>;
  async getTensor(
    symbol: string = 'EURUSD',
    options: TensorOptions = {},
  ): Promise<TensorResponse | Float32Array> {
    const norm = normalizeSymbol(symbol);
    if (!norm) {
      throw new ForexNewsRadarError(`Invalid instrument symbol: "${symbol}"`, {
        statusCode: 400,
        errorCode: 'invalid_symbol',
      });
    }

    const encoding = options.encoding ?? 'json';
    const propAccount = options.propAccount ?? true;
    const qs = new URLSearchParams();
    if (encoding === 'f32le') qs.set('encoding', 'f32le');
    const qsStr = qs.toString();
    const path = `/api/v1/tensor/${encodeURIComponent(norm)}${qsStr ? `?${qsStr}` : ''}`;
    const extraHeaders: Record<string, string> = {};
    if (options.ifNoneMatch) extraHeaders['If-None-Match'] = options.ifNoneMatch;

    if (encoding === 'f32le') {
      extraHeaders.Accept = 'application/octet-stream';
      const res = await this.#fetchRaw(path, extraHeaders);
      if (!res.ok) {
        const rawText = await res.text();
        let body: Record<string, unknown> = {};
        try {
          const parsed: unknown = JSON.parse(rawText);
          if (isRecord(parsed)) body = parsed;
        } catch {
          body = { raw: rawText.slice(0, 500) };
        }
        this.#throwHttpError(res, body, norm);
      }
      const buf = await res.arrayBuffer();
      return decodeTensorF32Le(buf);
    }

    const { data, etag } = await this.#requestJsonWithMeta<Record<string, unknown>>(
      path,
      norm,
      extraHeaders,
    );
    if (!data) {
      throw new NetworkError(`Unexpected empty tensor response from ${path}.`);
    }

    const rawObs = Array.isArray(data.observation)
      ? data.observation
      : Array.isArray(data.tensor)
        ? data.tensor
        : null;

    let observation: number[];
    let propActionMask: ActionMaskTuple;
    let ecnActionMask: ActionMaskTuple;

    if (rawObs && rawObs.length === 16 && rawObs.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      observation = rawObs as number[];
      propActionMask = data.prop_action_mask
        ? normalizeActionMask(data.prop_action_mask)
        : data.action_mask
          ? normalizeActionMask(data.action_mask)
          : [1, 0, 0, 1];
      ecnActionMask = data.ecn_action_mask
        ? normalizeActionMask(data.ecn_action_mask)
        : propActionMask;
    } else {
      const derived = buildObservationTensorFromCompact(
        data as unknown as CompactPairResponse,
      );
      observation = derived.observation;
      propActionMask = derived.prop_action_mask;
      ecnActionMask = derived.ecn_action_mask;
    }

    const actionMask: ActionMaskTuple = propAccount ? propActionMask : ecnActionMask;
    const status = normalizeStatus(data.status);
    const propSafe =
      typeof data.prop_safe_to_trade === 'boolean'
        ? data.prop_safe_to_trade
        : observation[1] === 1;
    const rawSafe =
      typeof data.safe_to_trade === 'boolean'
        ? data.safe_to_trade
        : observation[2] === 1;
    const derivedBias: DirectionBias =
      observation[3] === 1 ? 'BUY' : observation[3] === -1 ? 'SELL' : 'NEUTRAL';

    return {
      ok: data.ok !== false,
      schema: asOptionalString(data.schema) ?? TENSOR_SCHEMA,
      symbol: asOptionalString(data.symbol) ?? norm,
      ...(symbol !== norm ? { requested_symbol: symbol } : {}),
      dtype: 'float32',
      shape: [16],
      observation,
      observation_labels: Array.isArray(data.observation_labels)
        ? (data.observation_labels as string[])
        : OBSERVATION_LABELS,
      action_mask: actionMask,
      prop_action_mask: propActionMask,
      ecn_action_mask: ecnActionMask,
      action_labels: Array.isArray(data.action_labels)
        ? (data.action_labels as string[])
        : ACTION_LABELS,
      status,
      prop_safe_to_trade: propSafe,
      safe_to_trade: rawSafe,
      stale: data.stale !== false,
      direction_bias: data.direction_bias
        ? normalizeDirection(data.direction_bias, status)
        : derivedBias,
      veto_reason: asOptionalString(data.veto_reason),
      veto_remaining_sec: Math.max(0, Math.floor(asOptionalNumber(data.veto_remaining_sec) ?? 0)),
      prop_wait_sec: Math.max(0, Math.floor(asOptionalNumber(data.prop_wait_sec) ?? 0)),
      updated_at: asOptionalString(data.updated_at),
      etag,
    };
  }

  /**
   * Requests a short-TTL (30s) Ed25519 cryptographically signed Pre-Trade Clearance Capability
   * (`alg: "EdDSA"`, `typ: "fnr-clearance+jwt"`) via `GET /api/v1/clearance/:symbol`.
   * Verify offline via `verifyClearanceJwt(res.clearance_jwt, jwks)`.
   */
  async getClearance(
    symbol: string = 'EURUSD',
    options: ClearanceOptions = {},
  ): Promise<ClearanceResponse> {
    const norm = normalizeSymbol(symbol);
    if (!norm) {
      throw new ForexNewsRadarError(`Invalid instrument symbol: "${symbol}"`, {
        statusCode: 400,
        errorCode: 'invalid_symbol',
      });
    }

    const propAccount = options.propAccount ?? true;
    const qs = new URLSearchParams();
    qs.set('prop_account', propAccount ? 'true' : 'false');
    if (options.agentChecksum && options.agentChecksum.trim().length > 0) {
      qs.set('agent_checksum', options.agentChecksum.trim());
    }

    const raw = await this.#requestJson<Record<string, unknown>>(
      `/api/v1/clearance/${encodeURIComponent(norm)}?${qs.toString()}`,
      norm,
    );

    const jwt =
      asOptionalString(raw.clearance_jwt) ??
      asOptionalString(raw.token) ??
      asOptionalString(raw.jwt) ??
      '';
    const rawClaims = isRecord(raw.payload)
      ? (raw.payload as unknown as ClearanceClaims)
      : isRecord(raw.claims)
        ? (raw.claims as unknown as ClearanceClaims)
        : null;
    const status = normalizeStatus(rawClaims?.status ?? raw.status);
    const stale =
      typeof raw.stale === 'boolean'
        ? raw.stale
        : typeof rawClaims?.stale === 'boolean'
          ? rawClaims.stale
          : rawClaims?.feed_healthy === false;
    const propSafe = (rawClaims?.prop_safe_to_trade ?? raw.prop_safe_to_trade) === true;
    const rawSafe = (rawClaims?.safe_to_trade ?? raw.safe_to_trade) === true;
    const allowed =
      typeof raw.allowed_to_open_trade === 'boolean'
        ? raw.allowed_to_open_trade
        : typeof rawClaims?.allowed_to_open_trade === 'boolean'
          ? rawClaims.allowed_to_open_trade
          : !stale && (propAccount ? propSafe : rawSafe);

    const jwksUrl =
      asOptionalString(raw.jwks_url) ??
      asOptionalString(raw.jwks_uri) ??
      `${this.baseUrl}/.well-known/jwks.json`;
    const verifyAlg = asOptionalString(raw.verify_alg) ?? asOptionalString(raw.alg) ?? 'EdDSA';

    const claims: ClearanceClaims = rawClaims ?? {
      ver: 'fnr.clearance.v1',
      symbol: asOptionalString(raw.symbol) ?? norm,
      status,
      prop_account: propAccount,
      feed_healthy: !stale,
      prop_safe_to_trade: propSafe,
      safe_to_trade: rawSafe,
      allowed_to_open_trade: allowed,
      stale,
      direction_bias: normalizeDirection(raw.direction_bias, status),
      veto_reason: asOptionalString(raw.veto_reason),
      agent_checksum: asOptionalString(raw.agent_checksum) ?? options.agentChecksum ?? null,
    };

    const allowedActions = Array.isArray(claims.allowed_actions)
      ? claims.allowed_actions
      : allowed
        ? ['HOLD_FLAT', 'OPEN_BUY', 'OPEN_SELL', 'MANAGE_EXISTING']
        : ['HOLD_FLAT', 'MANAGE_EXISTING'];

    const iatIso =
      typeof claims.iat === 'number' && Number.isFinite(claims.iat)
        ? new Date(claims.iat * 1000).toISOString()
        : asOptionalString(raw.issued_at);
    const expIso =
      typeof claims.exp === 'number' && Number.isFinite(claims.exp)
        ? new Date(claims.exp * 1000).toISOString()
        : asOptionalString(raw.expires_at);

    return {
      ok: raw.ok !== false,
      schema: asOptionalString(claims.ver) ?? asOptionalString(raw.schema) ?? 'fnr.clearance.v1',
      symbol: asOptionalString(claims.symbol) ?? asOptionalString(raw.symbol) ?? norm,
      ...(symbol !== norm ? { requested_symbol: symbol } : {}),
      clearance_jwt: jwt,
      token: jwt,
      kid: asOptionalString(raw.kid),
      alg: verifyAlg,
      verify_alg: verifyAlg,
      jwks_url: jwksUrl,
      jwks_uri: jwksUrl,
      issued_at: iatIso,
      expires_at: expIso,
      ttl_sec: asOptionalNumber(claims.ttl_sec) ?? asOptionalNumber(raw.ttl_sec),
      allowed_to_open_trade: allowed,
      allowed_actions: allowedActions,
      prop_safe_to_trade: propSafe,
      safe_to_trade: rawSafe,
      stale,
      status,
      direction_bias: normalizeDirection(claims.direction_bias ?? raw.direction_bias, status),
      veto_reason: asOptionalString(claims.veto_reason ?? raw.veto_reason),
      tlog_tree_size: asOptionalNumber(claims.tlog_tree_size),
      agent_checksum: asOptionalString(claims.agent_checksum ?? raw.agent_checksum),
      payload: claims,
      claims,
    };
  }

  /**
   * Fetches the public Ed25519 JWKS (`/.well-known/jwks.json`) used for offline verification
   * of RFC 9421 response signatures and Ed25519 Pre-Trade Clearance JWTs.
   */
  async jwks(): Promise<JwksResponse> {
    return this.#requestJson<JwksResponse>('/.well-known/jwks.json');
  }

  /**
   * Lists all 19 deterministic historical (>=36h settled) and fault-injection replay scenarios
   * from `GET /api/v1/replay/scenarios`.
   */
  async replayScenarios(): Promise<ReplayCatalogResponse> {
    return this.#requestJson<ReplayCatalogResponse>('/api/v1/replay/scenarios');
  }

  /**
   * Evaluates a deterministic time-travel replay frame (`GET /api/v1/replay/:scenarioId`).
   */
  async replay(
    scenarioId: string,
    options: ReplayOptions & { compact: false },
  ): Promise<PairDetailResponse>;
  async replay(
    scenarioId: string,
    options?: ReplayOptions & { compact?: true },
  ): Promise<CompactPairResponse>;
  async replay(
    scenarioId: string,
    options: ReplayOptions = {},
  ): Promise<CompactPairResponse | PairDetailResponse> {
    const cleanId = String(scenarioId ?? '').trim();
    if (!cleanId) {
      throw new ForexNewsRadarError('replay requires a non-empty scenarioId.', {
        statusCode: 400,
        errorCode: 'invalid_scenario_id',
      });
    }
    const qs = new URLSearchParams();
    if (typeof options.t === 'number' && Number.isFinite(options.t)) {
      qs.set('t', String(Math.trunc(options.t)));
    }
    if (options.symbol && options.symbol.trim().length > 0) {
      qs.set('symbol', normalizeSymbol(options.symbol) || options.symbol.trim());
    }
    qs.set('compact', options.compact === false ? '0' : '1');
    return this.#requestJson<CompactPairResponse | PairDetailResponse>(
      `/api/v1/replay/${encodeURIComponent(cleanId)}?${qs.toString()}`,
    );
  }

  /**
   * Fail-closed one-line boolean guard. Never throws: returns `false` on HTTP 401/402/429,
   * timeouts, network errors, stale feeds, VETO shields, or pre-news windows.
   */
  async isSafe(
    symbol: string = 'EURUSD',
    options: { propAccount?: boolean } = {},
  ): Promise<boolean> {
    const res = await this.check(symbol, {
      compact: true,
      propAccount: options.propAccount ?? true,
      failClosed: true,
    });
    return res.isSafe;
  }

  /**
   * Fail-closed prop-firm boolean guard (`propAccount: true`). Never throws.
   */
  async isPropSafe(symbol: string = 'EURUSD'): Promise<boolean> {
    return this.isSafe(symbol, { propAccount: true });
  }

  /**
   * Fetches full real-time telemetry for one instrument (`GET /api/v1/pairs/:symbol`).
   */
  async pair(symbol: string = 'EURUSD', options: PairOptions = {}): Promise<PairDetailResponse> {
    const norm = normalizeSymbol(symbol);
    if (!norm) {
      throw new ForexNewsRadarError(`Invalid instrument symbol: "${symbol}"`, {
        statusCode: 400,
        errorCode: 'invalid_symbol',
      });
    }
    const qs = options.includeTrades === false ? '?include_trades=0' : '';
    return this.#requestJson<PairDetailResponse>(
      `/api/v1/pairs/${encodeURIComponent(norm)}${qs}`,
      norm,
    );
  }

  /**
   * Fetches the live 18-pair radar board (`GET /api/v1/pairs`).
   */
  async board(options: BoardOptions = {}): Promise<BoardResponse> {
    const compact = options.compact ?? true;
    const qs = compact ? '?compact=1' : '';
    const raw = await this.#requestJson<BoardResponse>(`/api/v1/pairs${qs}`);
    if (!options.filter || options.filter === 'all') {
      return {
        ...raw,
        applied_filter: 'all',
        returned_count: Array.isArray(raw.data) ? raw.data.length : 0,
      };
    }
    const stale = Boolean(raw.radar_health?.stale);
    const filtered = (raw.data ?? []).filter((row) =>
      matchesBoardFilter(row, options.filter!, stale),
    );
    return {
      ...raw,
      applied_filter: options.filter,
      returned_count: filtered.length,
      data: filtered,
    };
  }

  /**
   * Fetches the unified macro release, upcoming catalyst, and active VETO stream (`GET /api/v1/feed`).
   */
  async feed(params: FeedParams = {}): Promise<MacroFeedResponse> {
    const search = new URLSearchParams();
    if (params.limit !== undefined && Number.isFinite(params.limit)) {
      const clamped = Math.max(0, Math.min(50, Math.floor(params.limit)));
      search.set('limit', String(clamped));
    }
    if (params.currency) {
      search.set('currency', params.currency.trim().toUpperCase());
    }
    let symHint: string | undefined;
    if (params.symbol) {
      const norm = normalizeSymbol(params.symbol);
      if (!norm) {
        throw new ForexNewsRadarError(`Invalid instrument symbol: "${params.symbol}"`, {
          statusCode: 400,
          errorCode: 'invalid_symbol',
        });
      }
      search.set('symbol', norm);
      symHint = norm;
    }
    const qs = search.toString();
    return this.#requestJson<MacroFeedResponse>(
      `/api/v1/feed${qs ? `?${qs}` : ''}`,
      symHint,
    );
  }

  /**
   * Inspects active `FNR_API_KEY` entitlement scopes, expiries, and rate limits (`GET /api/v1/me`).
   */
  async me(): Promise<MeResponse> {
    return this.#requestJson<MeResponse>('/api/v1/me');
  }

  #normalizeCompactCheck(
    data: CompactPairResponse,
    fallbackSymbol: string,
    propAccount: boolean,
    requestedSymbol?: string,
  ): GateCheckResult {
    const status = normalizeStatus(data.status);
    const stale = data.stale !== false;
    const nextEventSec = asOptionalNumber(data.next_event_sec);
    const vetoRemainingSec = Math.max(
      0,
      Math.floor(asOptionalNumber(data.veto_remaining_sec) ?? 0),
    );
    const propWaitSec = Math.max(0, Math.floor(asOptionalNumber(data.prop_wait_sec) ?? 0));
    const signalAgeSec = asOptionalNumber(data.signal_age_sec);
    const directionBias = normalizeDirection(data.direction_bias, status);
    const driftPhase = stale ? null : computeDriftPhase(status, signalAgeSec, null);

    const localBufferOk =
      !propAccount || nextEventSec === null || nextEventSec > this.minPreNewsBufferSec;
    const rawSafe =
      data.ok === true &&
      data.safe_to_trade === true &&
      !stale &&
      status !== 'VETO' &&
      status !== 'PRE_NEWS';
    const propSafe = rawSafe && data.prop_safe_to_trade === true && localBufferOk;
    const allowed = propAccount ? propSafe : rawSafe;

    let vetoReason = asOptionalString(data.veto_reason);
    if (stale) {
      vetoReason = 'FEED_STALE';
    } else if (propAccount && !localBufferOk && !vetoReason) {
      vetoReason = 'PRE_NEWS_BUFFER';
    } else if (propAccount && !propSafe && propWaitSec > 0 && !vetoReason) {
      vetoReason = 'POST_NEWS_PROP_WINDOW';
    }

    const waitSeconds = propAccount
      ? Math.max(vetoRemainingSec, propWaitSec)
      : vetoRemainingSec;
    const canonicalSym = asOptionalString(data.symbol) ?? fallbackSymbol;

    return {
      ok: Boolean(data.ok),
      symbol: canonicalSym,
      ...(requestedSymbol && requestedSymbol !== canonicalSym
        ? { requested_symbol: requestedSymbol }
        : {}),
      status,
      state: status,
      prop_safe_to_trade: propSafe,
      prop_safe: propSafe,
      safe_to_trade: rawSafe,
      allowed_to_open_trade: allowed,
      stale,
      direction_bias: directionBias,
      direction: directionBias,
      impulse_level: Math.max(0, Math.floor(asOptionalNumber(data.impulse_level) ?? 0)),
      veto_remaining_sec: vetoRemainingSec,
      prop_wait_sec: propWaitSec,
      wait_seconds: waitSeconds,
      next_event_sec: nextEventSec,
      signal_age_sec: signalAgeSec,
      signal_expires_at: null,
      drift_phase: driftPhase,
      veto_reason: vetoReason,
      surprise_z: asOptionalNumber(data.surprise_z),
      updated_at: asOptionalString(data.updated_at),
      prop_account: propAccount,
      fail_closed: false,
      locked: false,
      unlock_url: null,
      trial_url: null,
      error: null,
      isPropSafe: propSafe,
      isSafe: allowed,
      isClear: !stale && status === 'CLEAR' && allowed,
      isDirectional: allowed && (status === 'BUY' || status === 'SELL'),
      isVetoed: !allowed || status === 'VETO' || status === 'PRE_NEWS',
    };
  }

  #normalizeFullCheck(
    detail: PairDetailResponse,
    propAccount: boolean,
    requestedSymbol?: string,
  ): GateCheckResult {
    const live = detail.live_state;
    const guidance = detail.agent_guidance;
    const status = normalizeStatus(live?.status);
    const stale = detail.radar_health?.stale !== false;
    const nextEventSec =
      asOptionalNumber(live?.next_event_sec) ??
      asOptionalNumber(detail.next_event?.starts_in_sec);
    const vetoRemainingSec = Math.max(
      0,
      Math.floor(
        asOptionalNumber(live?.veto_remaining_sec) ??
          asOptionalNumber(guidance?.wait_seconds) ??
          0,
      ),
    );
    const propWaitSec = Math.max(
      0,
      Math.floor(
        asOptionalNumber(live?.prop_wait_sec) ??
          asOptionalNumber(guidance?.prop_wait_seconds) ??
          asOptionalNumber(live?.prop_window_remaining_sec) ??
          0,
      ),
    );
    const signalAgeSec = asOptionalNumber(live?.signal_age_sec);
    const directionBias = normalizeDirection(undefined, status);
    const driftPhase = stale
      ? null
      : computeDriftPhase(status, signalAgeSec, live?.drift_phase ?? guidance?.drift_phase);

    const activeRelease = detail.recent_releases?.find((r) => r.is_active_now) ?? null;
    const surpriseZ = asOptionalNumber(activeRelease?.surprise_z);

    const localBufferOk =
      !propAccount || nextEventSec === null || nextEventSec > this.minPreNewsBufferSec;
    const rawSafe =
      detail.ok === true &&
      live?.safe_to_trade === true &&
      guidance?.safe_to_trade === true &&
      !stale &&
      status !== 'VETO' &&
      status !== 'PRE_NEWS';
    const propSafe =
      rawSafe &&
      live?.prop_safe_to_trade === true &&
      guidance?.prop_safe_to_trade === true &&
      localBufferOk;
    const allowed = propAccount ? propSafe : rawSafe;

    let vetoReason = asOptionalString(live?.veto_reason);
    if (stale) {
      vetoReason = 'FEED_STALE';
    } else if (propAccount && !localBufferOk && !vetoReason) {
      vetoReason = 'PRE_NEWS_BUFFER';
    } else if (propAccount && !propSafe && propWaitSec > 0 && !vetoReason) {
      vetoReason = 'POST_NEWS_PROP_WINDOW';
    }

    const waitSeconds = propAccount
      ? Math.max(vetoRemainingSec, propWaitSec)
      : vetoRemainingSec;

    return {
      ok: Boolean(detail.ok),
      symbol: detail.symbol,
      ...(requestedSymbol && requestedSymbol !== detail.symbol
        ? { requested_symbol: requestedSymbol }
        : {}),
      status,
      state: status,
      prop_safe_to_trade: propSafe,
      prop_safe: propSafe,
      safe_to_trade: rawSafe,
      allowed_to_open_trade: allowed,
      stale,
      direction_bias: directionBias,
      direction: directionBias,
      impulse_level: Math.max(0, Math.floor(asOptionalNumber(live?.impulse_level) ?? 0)),
      veto_remaining_sec: vetoRemainingSec,
      prop_wait_sec: propWaitSec,
      wait_seconds: waitSeconds,
      next_event_sec: nextEventSec,
      signal_age_sec: signalAgeSec,
      signal_expires_at: asOptionalString(live?.signal_expires_at),
      drift_phase: driftPhase,
      veto_reason: vetoReason,
      surprise_z: surpriseZ,
      updated_at: asOptionalString(live?.updated_at) ?? asOptionalString(detail.generated_at),
      prop_account: propAccount,
      fail_closed: false,
      locked: false,
      unlock_url: null,
      trial_url: null,
      error: null,
      isPropSafe: propSafe,
      isSafe: allowed,
      isClear: !stale && status === 'CLEAR' && allowed,
      isDirectional: allowed && (status === 'BUY' || status === 'SELL'),
      isVetoed: !allowed || status === 'VETO' || status === 'PRE_NEWS',
      detail,
    };
  }
}

/** Alias for `ForexNewsRadarClient`. */
export const ForexNewsRadar: typeof ForexNewsRadarClient = ForexNewsRadarClient;

/** Shorthand helper: check the pre-trade gate for one symbol. */
export function check(
  symbol: string = 'EURUSD',
  options: CheckOptions & ForexNewsRadarClientOptions = {},
): Promise<GateCheckResult> {
  const client = new ForexNewsRadarClient(options);
  return client.check(symbol, options);
}

/** Shorthand helper: batch check multiple symbols in one HTTP call. */
export function checkBatch(
  symbols: readonly string[],
  options: BatchCheckOptions & ForexNewsRadarClientOptions = {},
): Promise<BatchGateResponse> {
  const client = new ForexNewsRadarClient(options);
  return client.checkBatch(symbols, options);
}

/** Shorthand helper: fetch model-agnostic observation tensor (`json` or binary `f32le`). */
export function getTensor(
  symbol: string,
  options: TensorOptions & ForexNewsRadarClientOptions & { encoding: 'f32le' },
): Promise<Float32Array>;
export function getTensor(
  symbol?: string,
  options?: TensorOptions & ForexNewsRadarClientOptions & { encoding?: 'json' },
): Promise<TensorResponse>;
export function getTensor(
  symbol: string = 'EURUSD',
  options: TensorOptions & ForexNewsRadarClientOptions = {},
): Promise<TensorResponse | Float32Array> {
  const client = new ForexNewsRadarClient(options);
  return options.encoding === 'f32le'
    ? client.getTensor(symbol, { ...options, encoding: 'f32le' })
    : client.getTensor(symbol, { ...options, encoding: 'json' });
}

/** Shorthand helper: request an Ed25519 signed Pre-Trade Clearance Capability. */
export function getClearance(
  symbol: string = 'EURUSD',
  options: ClearanceOptions & ForexNewsRadarClientOptions = {},
): Promise<ClearanceResponse> {
  const client = new ForexNewsRadarClient(options);
  return client.getClearance(symbol, options);
}

/** Shorthand helper: fail-closed boolean trade guard (never throws). */
export function isSafe(
  symbol: string = 'EURUSD',
  options: { propAccount?: boolean } & ForexNewsRadarClientOptions = {},
): Promise<boolean> {
  const client = new ForexNewsRadarClient(options);
  return client.isSafe(symbol, options);
}

/** Shorthand helper: fail-closed prop-firm boolean trade guard (never throws). */
export function isPropSafe(
  symbol: string = 'EURUSD',
  options: ForexNewsRadarClientOptions = {},
): Promise<boolean> {
  const client = new ForexNewsRadarClient(options);
  return client.isPropSafe(symbol);
}

/** Shorthand helper: fetch full telemetry for one pair. */
export function pair(
  symbol: string = 'EURUSD',
  options: PairOptions & ForexNewsRadarClientOptions = {},
): Promise<PairDetailResponse> {
  const client = new ForexNewsRadarClient(options);
  return client.pair(symbol, options);
}

/** Shorthand helper: fetch the 18-pair live radar board. */
export function board(
  options: BoardOptions & ForexNewsRadarClientOptions = {},
): Promise<BoardResponse> {
  const client = new ForexNewsRadarClient(options);
  return client.board(options);
}

/** Shorthand helper: fetch the unified macro release & active VETO feed. */
export function feed(
  params: FeedParams = {},
  options: ForexNewsRadarClientOptions = {},
): Promise<MacroFeedResponse> {
  const client = new ForexNewsRadarClient(options);
  return client.feed(params);
}

/** Shorthand helper: inspect current `FNR_API_KEY` scopes and rate limits. */
export function me(options: ForexNewsRadarClientOptions = {}): Promise<MeResponse> {
  const client = new ForexNewsRadarClient(options);
  return client.me();
}
