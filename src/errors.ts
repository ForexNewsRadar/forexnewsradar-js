/**
 * Structured error hierarchy for ForexNewsRadar REST v4 responses.
 */

import type { X402Hint } from './types.ts';

export interface ForexNewsRadarErrorOptions {
  statusCode?: number | null;
  errorCode?: string;
  payload?: Record<string, unknown>;
  cause?: unknown;
}

/**
 * Base class for all ForexNewsRadar SDK errors.
 */
export class ForexNewsRadarError extends Error {
  readonly statusCode: number | null;
  readonly errorCode: string;
  readonly payload: Record<string, unknown>;

  constructor(message: string, options: ForexNewsRadarErrorOptions = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'ForexNewsRadarError';
    this.statusCode = options.statusCode ?? null;
    this.errorCode = options.errorCode ?? 'forexnewsradar_error';
    this.payload = options.payload ?? {};
  }
}

export interface PairLockedErrorOptions {
  symbol: string;
  display?: string;
  trialUrl?: string;
  unlockUrl?: string;
  unlockPairUrl?: string;
  unlockAllUrl?: string;
  authHint?: string;
  singlePriceUsd?: number;
  all18PriceUsd?: number;
  x402?: X402Hint | null;
  payload?: Record<string, unknown>;
}

/**
 * Raised when requesting a Pro instrument without an entitled `FNR_API_KEY` (HTTP 402).
 */
export class PairLockedError extends ForexNewsRadarError {
  readonly symbol: string;
  readonly display: string;
  readonly trialUrl: string;
  readonly unlockUrl: string;
  readonly unlockPairUrl: string;
  readonly unlockAllUrl: string;
  readonly authHint: string;
  readonly singlePriceUsd: number;
  readonly all18PriceUsd: number;
  readonly freeDemoSymbol: string;
  readonly x402: X402Hint | null;

  constructor(options: PairLockedErrorOptions) {
    const sym = String(options.symbol || 'PAIR').toUpperCase();
    const display = options.display || sym;
    const trialUrl = options.trialUrl || 'https://forexnewsradar.com/trial';
    const unlockUrl = options.unlockUrl || `https://forexnewsradar.com/?unlock=${sym}`;
    const unlockPairUrl =
      options.unlockPairUrl || `https://forexnewsradar.com/?unlock=${sym}&scope=single`;
    const unlockAllUrl = options.unlockAllUrl || 'https://forexnewsradar.com/?unlock=ALL';
    const singlePriceUsd = Number.isFinite(options.singlePriceUsd)
      ? Number(options.singlePriceUsd)
      : 9;
    const all18PriceUsd = Number.isFinite(options.all18PriceUsd)
      ? Number(options.all18PriceUsd)
      : 29;
    const authHint =
      options.authHint ||
      'Already have a trial, gift, or paid key? Pass Authorization: Bearer <FNR_API_KEY>, set FNR_API_KEY in env, or initialize new ForexNewsRadarClient({ apiKey }).';

    const message = [
      `${display} (${sym}) requires an entitled FNR_API_KEY ($${singlePriceUsd}/30d single pair or $${all18PriceUsd}/30d all 18 pairs, fixed-term pass, zero auto-renewal).`,
      `7-day free trial (all 18 pairs, email only, no card): ${trialUrl}`,
      `Unlock directly: ${unlockUrl}`,
      authHint,
      '(EUR/USD is live with no API key required.)',
    ].join('\n');

    super(message, {
      statusCode: 402,
      errorCode: 'pair_locked',
      payload: options.payload ?? {},
    });
    this.name = 'PairLockedError';
    this.symbol = sym;
    this.display = display;
    this.trialUrl = trialUrl;
    this.unlockUrl = unlockUrl;
    this.unlockPairUrl = unlockPairUrl;
    this.unlockAllUrl = unlockAllUrl;
    this.authHint = authHint;
    this.singlePriceUsd = singlePriceUsd;
    this.all18PriceUsd = all18PriceUsd;
    this.freeDemoSymbol = 'EURUSD';
    this.x402 = options.x402 ?? null;
  }
}

export interface TokenExpiredErrorOptions {
  message?: string;
  errorCode?: string;
  renewalUrl?: string;
  upgradeUrl?: string;
  singlePairUrl?: string;
  renewalHint?: string;
  isTrial?: boolean;
  planId?: string | null;
  tokenPrefix?: string | null;
  expiredAt?: string | null;
  payload?: Record<string, unknown>;
}

/**
 * Raised when the submitted `FNR_API_KEY` is expired, malformed, or invalid (HTTP 401).
 */
export class TokenExpiredError extends ForexNewsRadarError {
  readonly renewalUrl: string;
  readonly upgradeUrl: string;
  readonly singlePairUrl: string;
  readonly renewalHint: string;
  readonly isTrial: boolean;
  readonly isExpired: boolean;
  readonly planId: string | null;
  readonly tokenPrefix: string | null;
  readonly expiredAt: string | null;

  constructor(options: TokenExpiredErrorOptions = {}) {
    const errorCode = options.errorCode || 'token_expired';
    const isExpired = errorCode === 'token_expired';
    const renewalUrl = options.renewalUrl || options.upgradeUrl || 'https://forexnewsradar.com';
    const upgradeUrl = options.upgradeUrl || 'https://forexnewsradar.com/?unlock=ALL&extend=1';
    const singlePairUrl =
      options.singlePairUrl || 'https://forexnewsradar.com/?unlock=XAUUSD&scope=single&extend=1';
    const renewalHint =
      options.renewalHint ||
      `Renew or verify your FNR_API_KEY at ${renewalUrl}, or omit apiKey to query free live EUR/USD.`;
    const message =
      options.message ||
      (isExpired
        ? `FNR_API_KEY has expired. ${renewalHint}`
        : `Invalid FNR_API_KEY. ${renewalHint}`);

    super(message, {
      statusCode: 401,
      errorCode,
      payload: options.payload ?? {},
    });
    this.name = 'TokenExpiredError';
    this.renewalUrl = renewalUrl;
    this.upgradeUrl = upgradeUrl;
    this.singlePairUrl = singlePairUrl;
    this.renewalHint = renewalHint;
    this.isTrial = Boolean(options.isTrial);
    this.isExpired = isExpired;
    this.planId = options.planId ?? null;
    this.tokenPrefix = options.tokenPrefix ?? null;
    this.expiredAt = options.expiredAt ?? null;
  }
}

export interface RateLimitErrorOptions {
  message?: string;
  retryAfterSec?: number | null;
  limitPerMinute?: number | null;
  authenticated?: boolean | null;
  payload?: Record<string, unknown>;
}

/**
 * Raised when the caller exceeds the endpoint rate limit (HTTP 429).
 */
export class RateLimitError extends ForexNewsRadarError {
  readonly retryAfterSec: number | null;
  readonly limitPerMinute: number | null;
  readonly authenticated: boolean | null;

  constructor(options: RateLimitErrorOptions = {}) {
    const retryAfterSec =
      typeof options.retryAfterSec === 'number' && Number.isFinite(options.retryAfterSec)
        ? Math.max(0, Math.floor(options.retryAfterSec))
        : null;
    const waitNote = retryAfterSec !== null ? ` Retry after ${retryAfterSec}s.` : '';
    const message =
      options.message ||
      `ForexNewsRadar rate limit exceeded.${waitNote} Reduce polling frequency or pass FNR_API_KEY for 240 req/min.`;

    super(message, {
      statusCode: 429,
      errorCode: 'rate_limited',
      payload: options.payload ?? {},
    });
    this.name = 'RateLimitError';
    this.retryAfterSec = retryAfterSec;
    this.limitPerMinute =
      typeof options.limitPerMinute === 'number' && Number.isFinite(options.limitPerMinute)
        ? options.limitPerMinute
        : null;
    this.authenticated =
      typeof options.authenticated === 'boolean' ? options.authenticated : null;
  }
}

/**
 * Raised on transport failures, timeouts, or invalid JSON responses.
 */
export class NetworkError extends ForexNewsRadarError {
  constructor(message: string, options: { timeout?: boolean; cause?: unknown } = {}) {
    super(message, {
      statusCode: null,
      errorCode: options.timeout ? 'timeout' : 'network_error',
      cause: options.cause,
    });
    this.name = 'NetworkError';
  }
}
