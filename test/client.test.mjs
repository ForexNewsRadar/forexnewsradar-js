import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  ACTION_LABELS,
  ANTHROPIC_TOOLS,
  CANONICAL_PAIRS,
  ForexNewsRadarClient,
  ForexNewsRadarError,
  GEMINI_FUNCTION_DECLARATIONS,
  HIP3_ALIAS_MAP,
  NetworkError,
  OBSERVATION_LABELS,
  OPENAI_TOOLS,
  PairLockedError,
  RateLimitError,
  TokenExpiredError,
  decodeTensorF32Le,
  encodeTensorF32Le,
  executeToolCall,
  isCanonicalPair,
  isHip3Alias,
  normalizeSymbol,
  verifyClearanceJwt,
} from '../dist/index.js';
import { createForexNewsRadarTools } from '../dist/ai-sdk.js';
import { createOpenAIAgentsTools } from '../dist/openai-agents.js';
import { createLangGraphTools, createMacroGateNode } from '../dist/langgraph.js';
import { runCli } from '../dist/cli.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, '../bin/forexnewsradar.mjs');

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

function bytesToBase64Url(bytes) {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function signTestEd25519Jwt(header, payload, privateKey) {
  const h = bytesToBase64Url(Buffer.from(JSON.stringify(header), 'utf8'));
  const p = bytesToBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sigBuf = await crypto.subtle.sign(
    { name: 'Ed25519' },
    privateKey,
    new TextEncoder().encode(`${h}.${p}`),
  );
  const s = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${h}.${p}.${s}`;
}

const SAMPLE_COMPACT_CLEAR = {
  ok: true,
  symbol: 'EURUSD',
  status: 'CLEAR',
  prop_safe_to_trade: true,
  safe_to_trade: true,
  stale: false,
  direction_bias: 'NEUTRAL',
  impulse_level: 0,
  veto_remaining_sec: 0,
  prop_wait_sec: 0,
  next_event_sec: 3600,
  signal_age_sec: null,
  veto_reason: null,
  surprise_z: null,
  updated_at: '2026-12-30T15:32:04.000Z',
};

const SAMPLE_COMPACT_BUY = {
  ok: true,
  symbol: 'XAUUSD',
  status: 'BUY',
  prop_safe_to_trade: true,
  safe_to_trade: true,
  stale: false,
  direction_bias: 'BUY',
  impulse_level: 3,
  veto_remaining_sec: 0,
  prop_wait_sec: 0,
  next_event_sec: 7200,
  signal_age_sec: 120,
  veto_reason: null,
  surprise_z: 2.15,
  updated_at: '2026-12-31T13:30:25.000Z',
};

const SAMPLE_REPLAY_CPI_WHIPSAW = {
  ok: true,
  symbol: 'XAUUSD',
  status: 'VETO',
  prop_safe_to_trade: false,
  safe_to_trade: false,
  stale: false,
  direction_bias: 'NEUTRAL',
  impulse_level: 4,
  veto_remaining_sec: 1775,
  prop_wait_sec: 1775,
  next_event_sec: null,
  signal_age_sec: 25,
  veto_reason: 'Whipsaw',
  surprise_z: 1.85,
  updated_at: '2026-10-15T12:30:00.000Z',
};

const SAMPLE_FULL_PAIR = {
  ok: true,
  schema: 'forexnewsradar.pair_detail.v4',
  generated_at: '2026-12-31T19:06:56.851Z',
  symbol: 'EURUSD',
  display: 'EUR/USD',
  name: 'Euro / US Dollar',
  base: 'EUR',
  quote: 'USD',
  group: 'Majors',
  tier: 'free',
  radar_health: {
    synced_live: true,
    mode: 'live',
    last_heartbeat_at: '2026-12-31T19:04:22.000Z',
    heartbeat_age_sec: 154,
    stale: false,
  },
  agent_guidance: {
    safe_to_trade: true,
    prop_safe_to_trade: true,
    recommended_action: 'CLEAR_NORMAL_SETUP',
    trader_headline: 'NEUTRAL · NO ACTIVE NEWS',
    reason_code: 'CLEAR',
    wait_seconds: 0,
    prop_wait_seconds: 0,
    explanation: 'No active EUR or USD news shock on EUR/USD.',
  },
  live_state: {
    status: 'CLEAR',
    strength: 'normal',
    impulse_level: 0,
    veto_active: false,
    veto_reason: null,
    veto_until: null,
    veto_remaining_sec: 0,
    prop_window_remaining_sec: 0,
    prop_wait_sec: 0,
    next_event_sec: null,
    signal_age_sec: null,
    signal_expires_at: null,
    drift_phase: null,
    safe_to_trade: true,
    prop_safe_to_trade: true,
    trigger_event: null,
    updated_at: '2026-12-30T15:32:04.000Z',
  },
  next_event: null,
  recent_releases: [
    {
      event_id: '2026-12-31-1330-usd-claims',
      released_at: '2026-12-31T13:30:09.000Z',
      age_seconds: 20207,
      is_active_now: false,
      lifecycle: 'SETTLED',
      currency: 'USD',
      title: 'Jobless Claims',
      tier: 'medium',
      actual: '188K',
      forecast: '190K',
      previous: '181K',
      surprise_z: -0.09,
      impulse_strength: 'normal',
      pair_impact: { status: 'BUY', strength: 'strong', veto_reason: null },
    },
  ],
  archive_examples: [],
  strategy_activity: {
    execution_venue: 'Live ECN Portfolio',
    open_positions: [],
    recent_closed_trades: [],
  },
};

const SAMPLE_402_GOLD = {
  ok: false,
  error: 'pair_locked',
  status: 402,
  symbol: 'XAUUSD',
  display: 'XAU/USD',
  name: 'Gold Spot / US Dollar',
  message: 'XAUUSD requires entitlement.',
  free_trial_url: 'https://forexnewsradar.com/trial',
  free_trial_days: 7,
  auth_note:
    'Already have a trial, gift, or paid key? Pass it via Authorization: Bearer <FNR_API_KEY>.',
  unlock_single_usd: 9,
  unlock_all_18_usd: 29,
  unlock_url: 'https://forexnewsradar.com/?unlock=XAUUSD',
  unlock_pair_url: 'https://forexnewsradar.com/?unlock=XAUUSD&scope=single',
  unlock_all_url: 'https://forexnewsradar.com/?unlock=ALL',
};

const SAMPLE_401_EXPIRED = {
  ok: false,
  error: 'token_expired',
  is_trial: true,
  plan_id: 'trial_all_7d',
  token_prefix: 'tok_abcd',
  expired_at: '2026-12-30T00:00:00.000Z',
  message: 'Your 7-day ForexNewsRadar trial key has expired.',
  hint: 'Renew the same FNR_API_KEY in place at https://forexnewsradar.com/?unlock=ALL&extend=1.',
  upgrade_url: 'https://forexnewsradar.com/?unlock=ALL&extend=1',
  single_pair_url: 'https://forexnewsradar.com/?unlock=XAUUSD&scope=single&extend=1',
};

const SAMPLE_BOARD = {
  ok: true,
  schema: 'forexnewsradar.pairs.v4',
  compact: true,
  generated_at: '2026-12-31T19:07:10.540Z',
  execution_venue: 'Live ECN Portfolio',
  synced_live: true,
  radar_health: {
    synced_live: true,
    mode: 'live',
    last_heartbeat_at: '2026-12-31T19:04:22.000Z',
    heartbeat_age_sec: 168,
    stale: false,
  },
  auth: {
    authenticated: false,
    token_prefix: null,
    plan_id: 'free',
    scopes: ['EURUSD'],
    unlocked_count: 1,
    total_pairs: 18,
    expires_at: null,
    active_devices: null,
    max_devices: 2,
  },
  data: [
    {
      rank: 1,
      symbol: 'EURUSD',
      display: 'EUR/USD',
      group: 'Majors',
      tier: 'free',
      unlocked: true,
      live: {
        status: 'CLEAR',
        strength: 'normal',
        impulse_level: 0,
        veto_active: false,
        veto_reason: null,
        veto_until: null,
        veto_remaining_sec: 0,
        prop_window_remaining_sec: 0,
        prop_wait_sec: 0,
        next_event_sec: null,
        signal_age_sec: null,
        signal_expires_at: null,
        drift_phase: null,
        safe_to_trade: true,
        prop_safe_to_trade: true,
        next_event: null,
      },
    },
    {
      rank: 2,
      symbol: 'XAUUSD',
      display: 'XAU/USD',
      group: 'Metals',
      tier: 'pro',
      unlocked: false,
      next_event_sec: null,
      unlock_url: 'https://forexnewsradar.com/?unlock=XAUUSD&scope=single',
    },
  ],
};

const SAMPLE_FEED = {
  ok: true,
  schema: 'forexnewsradar.macro_feed.v4',
  generated_at: '2026-12-31T19:06:57.336Z',
  execution_venue: 'Live ECN Portfolio',
  radar_health: {
    synced_live: true,
    mode: 'live',
    last_heartbeat_at: '2026-12-31T19:04:22.000Z',
    heartbeat_age_sec: 155,
    stale: false,
  },
  subscription: {
    authenticated: false,
    tier: 'free',
    plan_id: 'free',
    scopes: ['EURUSD'],
    unlocked_pairs: ['EURUSD'],
    unlocked_count: 1,
    locked_pairs_count: 17,
    expires_at: null,
    upgrade_url: 'https://forexnewsradar.com/?unlock=ALL',
  },
  active_vetoes: [],
  upcoming_events: [],
  pair_matrix: [],
  releases: [],
};

const SAMPLE_ME = {
  ok: true,
  schema: 'forexnewsradar.me.v4',
  generated_at: '2026-12-31T19:06:57.383Z',
  authenticated: false,
  tier: 'free',
  token_prefix: null,
  plan_id: 'free',
  scopes: ['EURUSD'],
  entitlements: [{ scope: 'EURUSD', expires_at: null }],
  unlocked_pairs: ['EURUSD'],
  unlocked_count: 1,
  locked_pairs_count: 17,
  total_pairs: 18,
  expires_at: null,
  web_sessions: { active_devices: null, max_devices: 2 },
  rate_limit: {
    limit_per_minute: 120,
    remaining: 119,
    reset_in_sec: 60,
    reset_at_epoch: 1798744077,
  },
  free_trial_url: 'https://forexnewsradar.com/trial',
  free_trial_days: 7,
  upgrade_url: 'https://forexnewsradar.com/?unlock=ALL',
};

describe('symbols & Hyperliquid HIP-3 aliases', () => {
  it('normalizes broker suffixes, prefixes, delimiters, metals, and HIP-3 aliases strictly', () => {
    assert.equal(CANONICAL_PAIRS.length, 18);
    assert.equal(isCanonicalPair('XAUUSD'), true);
    assert.equal(isCanonicalPair('EURGBP'), false);
    assert.equal(normalizeSymbol('EURUSD.pro'), 'EURUSD');
    assert.equal(normalizeSymbol('mEURUSD'), 'EURUSD');
    assert.equal(normalizeSymbol('EUR/USD'), 'EURUSD');
    assert.equal(normalizeSymbol('XAUUSDm'), 'XAUUSD');
    assert.equal(normalizeSymbol('iXAUUSD.raw'), 'XAUUSD');
    assert.equal(normalizeSymbol('GOLD'), 'XAUUSD');
    assert.equal(normalizeSymbol('SILVER.ecn'), 'XAGUSD');
    assert.equal(normalizeSymbol('EURUSDc'), 'EURUSD');

    // Hyperliquid HIP-3 aliases
    assert.equal(HIP3_ALIAS_MAP['xyz:GOLD'], 'XAUUSD');
    assert.equal(isHip3Alias('xyz:GOLD'), true);
    assert.equal(isHip3Alias('xyz:SILVER'), true);
    assert.equal(isHip3Alias('xyz:EURUSD'), true);
    assert.equal(isHip3Alias('xyz:USDJPY'), true);
    assert.equal(isHip3Alias('xyz:BTC'), false);
    assert.equal(normalizeSymbol('xyz:GOLD'), 'XAUUSD');
    assert.equal(normalizeSymbol('XYZ:SILVER'), 'XAGUSD');
    assert.equal(normalizeSymbol('xyz:EURUSD'), 'EURUSD');
    assert.equal(normalizeSymbol('xyz:USDJPY'), 'USDJPY');
    assert.equal(normalizeSymbol('xyz:GOLD-PERP'), 'XAUUSD');
    assert.equal(normalizeSymbol('xyz:BTC'), 'XYZBTC');

    // Must reject crypto stablecoins & non-FX equities
    assert.equal(normalizeSymbol('EURUSDT'), 'EURUSDT');
    assert.equal(normalizeSymbol('GBPUSDC'), 'GBPUSDC');
    assert.equal(normalizeSymbol('GOLD.US'), 'GOLDUS');
  });
});

describe('ForexNewsRadarClient core + Wave 6A APIs', () => {
  it('handles 200 compact check with convenience helpers and drift_phase computation', async () => {
    const seenUrls = [];
    const seenAuth = [];
    const mockFetch = async (url, init) => {
      seenUrls.push(String(url));
      seenAuth.push(init?.headers?.Authorization ?? null);
      if (String(url).includes('/pairs/XAUUSD?compact=1')) {
        return jsonResponse(SAMPLE_COMPACT_BUY);
      }
      return jsonResponse(SAMPLE_COMPACT_CLEAR);
    };

    const client = new ForexNewsRadarClient({ apiKey: null, fetch: mockFetch });
    const eur = await client.check('EURUSD.pro');
    assert.equal(seenUrls[0], 'https://forexnewsradar.com/api/v1/pairs/EURUSD?compact=1');
    assert.equal(seenAuth[0], null);
    assert.equal(eur.symbol, 'EURUSD');
    assert.equal(eur.requested_symbol, 'EURUSD.pro');
    assert.equal(eur.isPropSafe, true);
    assert.equal(eur.isClear, true);

    const proClient = new ForexNewsRadarClient({ apiKey: 'test_token_123456', fetch: mockFetch });
    assert.ok(proClient.toString().includes('test_token***'));
    assert.equal(proClient.toString().includes('123456'), false);
    const gold = await proClient.check('xyz:GOLD');
    assert.equal(seenUrls[1], 'https://forexnewsradar.com/api/v1/pairs/XAUUSD?compact=1');
    assert.equal(seenAuth[1], 'Bearer test_token_123456');
    assert.equal(gold.symbol, 'XAUUSD');
    assert.equal(gold.requested_symbol, 'xyz:GOLD');
    assert.equal(gold.status, 'BUY');
    assert.equal(gold.drift_phase, 'FRESH');
    assert.equal(gold.isDirectional, true);
  });

  it('supports checkBatch() with HIP-3 normalization, locked pairs, and ETag/304', async () => {
    const seenUrls = [];
    const seenEtags = [];
    const mockFetch = async (url, init) => {
      seenUrls.push(String(url));
      seenEtags.push(init?.headers?.['If-None-Match'] ?? null);
      if (init?.headers?.['If-None-Match'] === '"etag-batch-1"') {
        return new Response(null, { status: 304, headers: { ETag: '"etag-batch-1"' } });
      }
      return jsonResponse(
        {
          ok: true,
          schema: 'forexnewsradar.gate_batch.v1',
          generated_at: '2026-12-31T19:00:00.000Z',
          requested_count: 3,
          unlocked_count: 2,
          locked_count: 1,
          stale: false,
          symbols: ['EURUSD', 'XAUUSD', 'USDJPY'],
          gates: {
            EURUSD: SAMPLE_COMPACT_CLEAR,
            XAUUSD: SAMPLE_COMPACT_BUY,
            USDJPY: {
              ok: false,
              locked: true,
              error: 'pair_locked',
              symbol: 'USDJPY',
              status: 'VETO',
              safe_to_trade: false,
              prop_safe_to_trade: false,
              trial_url: 'https://forexnewsradar.com/trial',
            },
          },
        },
        200,
        { ETag: '"etag-batch-1"' },
      );
    };

    const client = new ForexNewsRadarClient({ apiKey: null, fetch: mockFetch });
    const batch = await client.checkBatch(['EURUSD', 'xyz:GOLD', 'xyz:USDJPY']);
    assert.equal(
      seenUrls[0],
      'https://forexnewsradar.com/api/v1/gate/batch?symbols=EURUSD%2CXAUUSD%2CUSDJPY',
    );
    assert.equal(batch.etag, '"etag-batch-1"');
    assert.equal(batch.not_modified, false);
    assert.equal(batch.items.length, 3);
    assert.equal(batch.by_requested['xyz:GOLD']?.symbol, 'XAUUSD');
    assert.equal(batch.by_requested['xyz:GOLD']?.status, 'BUY');
    assert.equal(batch.by_requested['xyz:USDJPY']?.locked, true);
    assert.deepEqual(batch.locked, ['USDJPY']);
    assert.equal(batch.all_safe, false);
    assert.equal(batch.trial_url, 'https://forexnewsradar.com/trial');

    const cached = await client.checkBatch(['EURUSD', 'xyz:GOLD'], {
      ifNoneMatch: '"etag-batch-1"',
    });
    assert.equal(seenEtags[1], '"etag-batch-1"');
    assert.equal(cached.not_modified, true);
    assert.equal(cached.etag, '"etag-batch-1"');
  });

  it('supports getTensor() via /api/v1/tensor/:symbol in JSON and binary f32le DataView LE modes', async () => {
    const sampleObs = [
      1, 1, 1, 1, 0.75, 0.696, 1, 0, 0, 0, 0.9355, 0, 0, 0, 0, 0,
    ];
    const encodedBytes = encodeTensorF32Le(sampleObs);
    assert.equal(encodedBytes.byteLength, 64);

    const mockFetch = async (url, init) => {
      const u = String(url);
      assert.match(u, /\/api\/v1\/tensor\/XAUUSD/);
      if (u.includes('encoding=f32le')) {
        assert.equal(init?.headers?.Accept, 'application/octet-stream');
        return new Response(encodedBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }
      return jsonResponse({
        ok: true,
        schema: 'fnr.tensor.v1',
        symbol: 'XAUUSD',
        dtype: 'float32',
        shape: [16],
        observation: sampleObs,
        prop_action_mask: [1, 1, 0, 1],
        ecn_action_mask: [1, 1, 0, 1],
        status: 'BUY',
        stale: false,
        updated_at: '2026-12-31T13:30:25.000Z',
      });
    };

    const client = new ForexNewsRadarClient({ apiKey: 'test_key', fetch: mockFetch });

    const jsonTensor = await client.getTensor('xyz:GOLD', { encoding: 'json' });
    assert.equal(jsonTensor.schema, 'fnr.tensor.v1');
    assert.equal(jsonTensor.symbol, 'XAUUSD');
    assert.equal(jsonTensor.requested_symbol, 'xyz:GOLD');
    assert.equal(jsonTensor.observation.length, 16);
    assert.deepEqual(jsonTensor.prop_action_mask, [1, 1, 0, 1]);
    assert.deepEqual(jsonTensor.action_mask, [1, 1, 0, 1]);
    assert.equal(jsonTensor.direction_bias, 'BUY');
    assert.equal(OBSERVATION_LABELS.length, 16);
    assert.equal(ACTION_LABELS.length, 4);

    const binTensor = await client.getTensor('xyz:GOLD', { encoding: 'f32le' });
    assert.ok(binTensor instanceof Float32Array);
    assert.equal(binTensor.length, 16);
    assert.equal(binTensor[0], 1);
    assert.ok(Math.abs(binTensor[4] - 0.75) < 1e-6);
    assert.ok(Math.abs(binTensor[5] - 0.696) < 1e-5);

    // Reject truncated binary buffer fail-closed
    assert.throws(() => decodeTensorF32Le(new Uint8Array(32)), NetworkError);
  });

  it('supports getClearance() + offline WebCrypto Ed25519 verifyClearanceJwt() (Wave 6A fnr-clearance+jwt)', async () => {
    const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    const pubJwkRaw = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const jwks = {
      keys: [
        {
          kty: 'OKP',
          crv: 'Ed25519',
          x: pubJwkRaw.x,
          kid: 'fnr-test-kid-1',
          use: 'sig',
          alg: 'EdDSA',
        },
      ],
    };

    const nowSec = 1800000000;
    const checksum64 = 'a'.repeat(64);
    const validClaims = {
      ver: 'fnr.clearance.v1',
      iss: 'https://forexnewsradar.com',
      iat: nowSec,
      exp: nowSec + 30,
      ttl_sec: 30,
      symbol: 'XAUUSD',
      prop_account: true,
      status: 'BUY',
      feed_healthy: true,
      safe_to_trade: true,
      prop_safe_to_trade: true,
      direction_bias: 'BUY',
      allowed_actions: ['HOLD_FLAT', 'OPEN_BUY', 'MANAGE_EXISTING'],
      prop_action_mask: [1, 1, 0, 1],
      ecn_action_mask: [1, 1, 0, 1],
      veto_reason: null,
      prop_wait_sec: 0,
      tlog_tree_size: 42,
      agent_checksum: checksum64,
    };

    const signedJwt = await signTestEd25519Jwt(
      {
        alg: 'EdDSA',
        typ: 'fnr-clearance+jwt',
        kid: 'fnr-test-kid-1',
        jku: 'https://forexnewsradar.com/.well-known/jwks.json',
      },
      validClaims,
      kp.privateKey,
    );

    const mockFetch = async (url) => {
      const u = String(url);
      if (u.includes('/api/v1/clearance/XAUUSD')) {
        assert.match(u, /prop_account=true/);
        assert.match(u, new RegExp(`agent_checksum=${checksum64}`));
        return jsonResponse({
          ok: true,
          clearance_jwt: signedJwt,
          payload: validClaims,
          jwks_url: 'https://forexnewsradar.com/.well-known/jwks.json',
          verify_alg: 'EdDSA',
        });
      }
      if (u.endsWith('/.well-known/jwks.json')) {
        return jsonResponse(jwks);
      }
      return jsonResponse({ ok: false }, 404);
    };

    const client = new ForexNewsRadarClient({ apiKey: 'test_key', fetch: mockFetch });
    const clearance = await client.getClearance('xyz:GOLD', {
      propAccount: true,
      agentChecksum: checksum64,
    });
    assert.equal(clearance.tlog_tree_size, 42);
    assert.equal(clearance.verify_alg, 'EdDSA');
    assert.equal(clearance.jwks_url, 'https://forexnewsradar.com/.well-known/jwks.json');
    const fetchedJwks = await client.jwks();

    const verified = await verifyClearanceJwt(clearance.clearance_jwt, fetchedJwks, {
      nowSec: nowSec + 5,
      expectedSymbol: 'xyz:GOLD',
      expectedIssuer: 'https://forexnewsradar.com',
      expectedAgentChecksum: checksum64,
      requirePropSafe: true,
    });
    assert.equal(verified.valid, true);
    assert.equal(verified.allowedToOpenTrade, true);
    assert.equal(verified.remainingSec, 25);

    // Reject expired clearance JWT
    const expired = await verifyClearanceJwt(clearance.clearance_jwt, fetchedJwks, {
      nowSec: nowSec + 100,
    });
    assert.equal(expired.valid, false);
    assert.equal(expired.expired, true);
    assert.equal(expired.reason, 'token_expired');

    // Reject tampered payload bytes
    const parts = signedJwt.split('.');
    const tamperedPayload = bytesToBase64Url(
      Buffer.from(JSON.stringify({ ...validClaims, symbol: 'EURUSD' }), 'utf8'),
    );
    const tampered = await verifyClearanceJwt(`${parts[0]}.${tamperedPayload}.${parts[2]}`, jwks, {
      nowSec,
    });
    assert.equal(tampered.valid, false);
    assert.equal(tampered.reason, 'invalid_signature');

    // Reject alg: "none" attack
    const algNone = `${bytesToBase64Url(Buffer.from('{"alg":"none","typ":"fnr-clearance+jwt"}'))}.${parts[1]}.${parts[2]}`;
    const noneRes = await verifyClearanceJwt(algNone, jwks, { nowSec });
    assert.equal(noneRes.valid, false);
    assert.equal(noneRes.reason, 'unsupported_jwt_alg');

    // Reject agent_checksum mismatch
    const wrongAgent = await verifyClearanceJwt(signedJwt, jwks, {
      nowSec,
      expectedAgentChecksum: 'b'.repeat(64),
    });
    assert.equal(wrongAgent.valid, false);
    assert.equal(wrongAgent.reason, 'agent_checksum_mismatch');
  });

  it('handles pair()/board()/feed()/me() and structured errors (402/401/429/buffer/network)', async () => {
    const mockFetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/api/v1/pairs/EURUSD')) return jsonResponse(SAMPLE_FULL_PAIR);
      if (u.includes('/api/v1/pairs?compact=1')) return jsonResponse(SAMPLE_BOARD);
      if (u.includes('/api/v1/feed?limit=5&currency=USD')) return jsonResponse(SAMPLE_FEED);
      if (u.endsWith('/api/v1/me')) return jsonResponse(SAMPLE_ME);
      return jsonResponse({ ok: false, error: 'not_found' }, 404);
    };

    const client = new ForexNewsRadarClient({ apiKey: null, fetch: mockFetch });
    const fullCheck = await client.check('EURUSD', { compact: false });
    assert.equal(fullCheck.isPropSafe, true);
    assert.equal(fullCheck.detail?.schema, 'forexnewsradar.pair_detail.v4');

    const metalsBoard = await client.board({ filter: 'Metals' });
    assert.equal(metalsBoard.returned_count, 1);
    assert.equal(metalsBoard.data[0]?.symbol, 'XAUUSD');

    const feedRes = await client.feed({ currency: 'usd', limit: 5 });
    assert.equal(feedRes.schema, 'forexnewsradar.macro_feed.v4');

    const meRes = await client.me();
    assert.equal(meRes.rate_limit.limit_per_minute, 120);

    // 402
    const lockedClient = new ForexNewsRadarClient({
      apiKey: null,
      fetch: async () => jsonResponse(SAMPLE_402_GOLD, 402),
    });
    await assert.rejects(() => lockedClient.check('XAUUSD'), PairLockedError);
    assert.equal(await lockedClient.isPropSafe('XAUUSD'), false);

    // 401
    const expClient = new ForexNewsRadarClient({
      apiKey: 'expired_key',
      fetch: async () => jsonResponse(SAMPLE_401_EXPIRED, 401),
    });
    await assert.rejects(() => expClient.pair('XAUUSD'), TokenExpiredError);

    // 429
    const rlClient = new ForexNewsRadarClient({
      apiKey: null,
      fetch: async () =>
        jsonResponse({ ok: false, error: 'rate_limited', retry_after_sec: 42 }, 429, {
          'Retry-After': '45',
        }),
    });
    await assert.rejects(
      () => rlClient.check('EURUSD'),
      (err) => err instanceof RateLimitError && err.retryAfterSec === 45,
    );

    // Local buffer + network error
    const bufClient = new ForexNewsRadarClient({
      apiKey: null,
      minPreNewsBufferSec: 300,
      fetch: async () => jsonResponse({ ...SAMPLE_COMPACT_CLEAR, next_event_sec: 180 }),
    });
    assert.equal((await bufClient.check('EURUSD', { propAccount: true })).isSafe, false);
    assert.equal((await bufClient.check('EURUSD', { propAccount: false })).isSafe, true);

    const netClient = new ForexNewsRadarClient({
      apiKey: null,
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await assert.rejects(() => netClient.pair('EURUSD'), NetworkError);
    assert.equal(await netClient.isSafe('EURUSD'), false);
  });
});

describe('multi-LLM tools & native agent framework sub-exports', () => {
  it('exports valid OPENAI_TOOLS, GEMINI_FUNCTION_DECLARATIONS, ANTHROPIC_TOOLS, and executeToolCall', async () => {
    const expected = [
      'check_prop_trade_gate',
      'get_pair_telemetry',
      'list_radar_pairs',
      'get_macro_feed',
      'get_entitlement_status',
    ];
    assert.deepEqual(
      OPENAI_TOOLS.map((t) => t.function.name),
      expected,
    );
    assert.deepEqual(
      GEMINI_FUNCTION_DECLARATIONS.map((d) => d.name),
      expected,
    );
    assert.deepEqual(
      ANTHROPIC_TOOLS.map((t) => t.name),
      expected,
    );

    const mockFetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/api/v1/pairs/EURUSD')) return jsonResponse(SAMPLE_FULL_PAIR);
      if (u.includes('/api/v1/pairs/XAUUSD')) return jsonResponse(SAMPLE_402_GOLD, 402);
      if (u.includes('/api/v1/pairs?compact=1')) return jsonResponse(SAMPLE_BOARD);
      if (u.includes('/api/v1/feed')) return jsonResponse(SAMPLE_FEED);
      if (u.endsWith('/api/v1/me')) return jsonResponse(SAMPLE_ME);
      return jsonResponse({ ok: false }, 404);
    };

    const client = new ForexNewsRadarClient({ apiKey: null, fetch: mockFetch });
    const gate = await executeToolCall(
      client,
      'check_prop_trade_gate',
      JSON.stringify({ symbol: 'EURUSD.pro', prop_account: true }),
    );
    assert.equal(gate.ok, true);
    assert.equal(gate.allowed_to_open_trade, true);

    const lockedGate = await executeToolCall(client, 'check_prop_trade_gate', {
      symbol: 'xyz:GOLD',
    });
    assert.equal(lockedGate.ok, false);
    assert.equal(lockedGate.status, 'LOCKED_PRO_PAIR');
    assert.equal(lockedGate.free_trial_url, 'https://forexnewsradar.com/trial');
  });

  it('works cleanly with forexnewsradar/ai-sdk, forexnewsradar/openai-agents, and forexnewsradar/langgraph', async () => {
    const mockFetch = async (url) => {
      const u = String(url);
      if (u.includes('/api/v1/pairs/EURUSD?compact=1')) return jsonResponse(SAMPLE_COMPACT_CLEAR);
      if (u.endsWith('/api/v1/pairs/EURUSD')) return jsonResponse(SAMPLE_FULL_PAIR);
      if (u.includes('/api/v1/gate/batch')) {
        return jsonResponse({
          ok: true,
          results: { EURUSD: SAMPLE_COMPACT_CLEAR, XAUUSD: SAMPLE_COMPACT_BUY },
        });
      }
      if (u.includes('/api/v1/clearance/EURUSD')) {
        return jsonResponse({
          ok: true,
          symbol: 'EURUSD',
          clearance_jwt: 'h.p.s',
          allowed_to_open_trade: true,
          prop_safe_to_trade: true,
          safe_to_trade: true,
          stale: false,
          status: 'CLEAR',
          direction_bias: 'NEUTRAL',
        });
      }
      return jsonResponse({ ok: false }, 404);
    };

    const client = new ForexNewsRadarClient({ apiKey: 'test_key', fetch: mockFetch });

    // Vercel AI SDK adapter
    const aiTools = createForexNewsRadarTools(client);
    assert.equal(aiTools.check_prop_trade_gate.parameters.jsonSchema.type, 'object');
    assert.equal(aiTools.check_batch_gates.inputSchema.jsonSchema.type, 'object');
    const aiBatch = await aiTools.check_batch_gates.execute({
      symbols: ['EURUSD', 'xyz:GOLD'],
    });
    assert.equal(aiBatch.all_safe, true);

    // OpenAI Agents SDK adapter
    const oaTools = createOpenAIAgentsTools(client);
    assert.equal(oaTools.length, 7);
    const oaGate = oaTools.find((t) => t.name === 'check_prop_trade_gate');
    assert.ok(oaGate);
    assert.equal(await oaGate.needsApproval(), false);
    assert.equal(await oaGate.isEnabled(), true);
    const oaRaw = await oaGate.invoke({}, JSON.stringify({ symbol: 'EURUSD' }));
    assert.equal(JSON.parse(oaRaw).allowed_to_open_trade, true);

    // LangGraph adapter + StateGraph node
    const lgTools = createLangGraphTools(client);
    assert.equal(lgTools.length, 7);
    const lgClearance = lgTools.find((t) => t.name === 'get_clearance_ticket');
    assert.ok(lgClearance);
    const lgOut = JSON.parse(await lgClearance.invoke({ symbol: 'EURUSD' }));
    assert.equal(lgOut.clearance_jwt, 'h.p.s');

    const gateNode = createMacroGateNode(client, { propAccount: true });
    const nextState = await gateNode({ symbol: 'EURUSD' });
    assert.equal(nextState.allowed_to_open_trade, true);
    assert.equal(nextState.gate_verdict.symbol, 'EURUSD');
  });
});

describe('CLI (doctor, replay, batch, non-TTY auto-JSON)', () => {
  const capture = (isTty = true) => {
    const out = [];
    const err = [];
    return {
      out,
      err,
      io: {
        stdout: (l) => out.push(l),
        stderr: (l) => err.push(l),
        isTty,
      },
    };
  };

  it('runs doctor with deterministic exit codes (0=healthy, 2=blocked, 1=error) and /trial handoff', async () => {
    const healthyFetch = async (url) => {
      const u = String(url);
      if (u.includes('/api/v1/pairs/EURUSD?compact=1')) return jsonResponse(SAMPLE_COMPACT_CLEAR);
      if (u.includes('/api/v1/replay/xauusd-us-cpi-whipsaw')) return jsonResponse(SAMPLE_REPLAY_CPI_WHIPSAW);
      if (u.endsWith('/.well-known/jwks.json')) {
        return jsonResponse({ keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'abc', kid: 'k1' }] });
      }
      if (u.includes('/api/v1/pairs/XAUUSD?compact=1')) return jsonResponse(SAMPLE_402_GOLD, 402);
      return jsonResponse({ ok: false }, 404);
    };

    // Non-TTY auto-JSON -> exit 0 + 1-line /trial handoff since keyless
    const nonTtyCap = capture(false);
    const code0 = await runCli(['doctor'], {
      ...nonTtyCap.io,
      env: {},
      fetch: healthyFetch,
    });
    assert.equal(code0, 0);
    const report0 = JSON.parse(nonTtyCap.out.join('\n'));
    assert.equal(report0.healthy, true);
    assert.equal(report0.checks.length, 3);
    assert.match(report0.trial_handoff, /https:\/\/forexnewsradar\.com\/trial/);

    // Requesting locked XAUUSD via doctor -> exit 2 + /trial handoff
    const lockedCap = capture(false);
    const code2 = await runCli(['doctor', 'XAUUSD'], {
      ...lockedCap.io,
      env: {},
      fetch: healthyFetch,
    });
    assert.equal(code2, 2);
    const report2 = JSON.parse(lockedCap.out.join('\n'));
    assert.equal(report2.exit_code, 2);
    assert.match(report2.trial_handoff, /https:\/\/forexnewsradar\.com\/trial/);

    // Broken JWKS endpoint -> exit 1
    const errCap = capture(false);
    const code1 = await runCli(['doctor'], {
      ...errCap.io,
      env: {},
      fetch: async (url) => {
        const u = String(url);
        if (u.includes('/api/v1/pairs/EURUSD?compact=1')) return jsonResponse(SAMPLE_COMPACT_CLEAR);
        if (u.includes('/api/v1/replay/xauusd-us-cpi-whipsaw')) return jsonResponse(SAMPLE_REPLAY_CPI_WHIPSAW);
        return jsonResponse({ ok: false }, 503);
      },
    });
    assert.equal(code1, 1);
  });

  it('supports replay and batch commands with HIP-3 aliases and deterministic exit codes', async () => {
    const mockFetch = async (url) => {
      const u = String(url);
      if (u.includes('/api/v1/replay/xauusd-us-cpi-whipsaw')) {
        return jsonResponse(SAMPLE_REPLAY_CPI_WHIPSAW);
      }
      if (u.includes('/api/v1/replay/xauusd-us-nfp-buy-impulse')) {
        return jsonResponse(SAMPLE_COMPACT_BUY);
      }
      if (u.includes('/api/v1/gate/batch')) {
        return jsonResponse({
          ok: true,
          results: {
            EURUSD: SAMPLE_COMPACT_CLEAR,
            XAUUSD: SAMPLE_COMPACT_BUY,
          },
        });
      }
      return jsonResponse({ ok: false }, 404);
    };

    const replayVeto = capture(false);
    const rCode = await runCli(['replay', 'xauusd-us-cpi-whipsaw', '--t', '25'], {
      ...replayVeto.io,
      env: {},
      fetch: mockFetch,
    });
    assert.equal(rCode, 2);
    assert.equal(JSON.parse(replayVeto.out.join('\n')).veto_reason, 'Whipsaw');

    const replayBuy = capture(false);
    const rBuyCode = await runCli(['replay', 'xauusd-us-nfp-buy-impulse', '--t', '1800'], {
      ...replayBuy.io,
      env: {},
      fetch: mockFetch,
    });
    assert.equal(rBuyCode, 0);

    const batchCap = capture(false);
    const bCode = await runCli(['batch', 'EURUSD,XAUUSD,xyz:GOLD'], {
      ...batchCap.io,
      env: {},
      fetch: mockFetch,
    });
    assert.equal(bCode, 0);
    const batchJson = JSON.parse(batchCap.out.join('\n'));
    assert.equal(batchJson.all_safe, true);
    assert.equal(batchJson.by_requested['xyz:GOLD'].symbol, 'XAUUSD');
  });

  it('keeps existing check/board/help/bin behavior intact', async () => {
    const helpCap = capture(true);
    assert.equal(await runCli(['--help'], helpCap.io), 0);
    assert.match(helpCap.out.join('\n'), /forexnewsradar doctor/);

    const vetoCap = capture(true);
    const vetoCode = await runCli(['check', 'EURUSD'], {
      ...vetoCap.io,
      env: {},
      fetch: async () =>
        jsonResponse({
          ...SAMPLE_COMPACT_CLEAR,
          status: 'VETO',
          safe_to_trade: false,
          prop_safe_to_trade: false,
          veto_reason: 'Whipsaw',
          veto_remaining_sec: 180,
        }),
    });
    assert.equal(vetoCode, 2);
    assert.match(vetoCap.out.join('\n'), /DO NOT TRADE/);

    // Spawn real executable bin/forexnewsradar.mjs --help and --version (non-TTY auto-JSON)
    const { stdout: helpOut } = await execFileAsync(process.execPath, [BIN_PATH, '--help']);
    assert.match(helpOut, /forexnewsradar doctor/);

    const { stdout: verOut } = await execFileAsync(process.execPath, [BIN_PATH, '--version']);
    assert.equal(JSON.parse(verOut).version, '1.0.0');
  });
});
