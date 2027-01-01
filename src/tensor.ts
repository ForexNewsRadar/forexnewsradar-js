/**
 * Model-agnostic Observation Tensor (`float32[16]`, schema `fnr.tensor.v1`) &
 * Gymnasium/PettingZoo Runtime Action Mask (`int8[4]`) codec.
 *
 * 1:1 formula parity with ForexNewsRadar Wave 6A `src/tensor-codec.js`.
 * Zero runtime dependencies; deterministic little-endian IEEE-754 decoding via `DataView`.
 */

import { NetworkError } from './errors.ts';
import type { ActionMaskTuple, CompactPairResponse } from './types.ts';

export const TENSOR_SCHEMA: 'fnr.tensor.v1' = 'fnr.tensor.v1';
export const TENSOR_FLOAT_COUNT: 16 = 16;
export const TENSOR_F32LE_BYTES: 64 = 64;

export const OBSERVATION_LABELS: readonly string[] = Object.freeze([
  'feed_healthy',
  'prop_safe',
  'ecn_safe',
  'direction_bias',
  'impulse_norm',
  'surprise_z_norm',
  'surprise_z_present',
  'pre_news_proximity',
  'veto_rem_norm',
  'prop_wait_norm',
  'signal_freshness',
  'veto_pre_news',
  'veto_whipsaw',
  'veto_collision',
  'veto_foreign_noise',
  'veto_toxic_window',
]);

export const ACTION_LABELS: readonly ['HOLD_FLAT', 'OPEN_BUY', 'OPEN_SELL', 'MANAGE_EXISTING'] =
  Object.freeze(['HOLD_FLAT', 'OPEN_BUY', 'OPEN_SELL', 'MANAGE_EXISTING'] as const);

const LOG1P_3600 = Math.log1p(3600);
const LOG1P_1800 = Math.log1p(1800);

function clamp(x: number, lo: number, hi: number): number {
  if (!Number.isFinite(x)) return lo;
  const clamped = Math.min(hi, Math.max(lo, x));
  return clamped === 0 ? 0 : clamped;
}

function computeActionMask(
  feedHealthy: number,
  isSafe: number,
  dirBias: number,
): ActionMaskTuple {
  if (!feedHealthy || !isSafe) return [1, 0, 0, 1];
  if (dirBias === 1) return [1, 1, 0, 1];
  if (dirBias === -1) return [1, 0, 1, 1];
  return [1, 1, 1, 1];
}

/**
 * Decodes a raw 64-byte IEEE-754 little-endian binary observation tensor (`f32le`)
 * into a 16-element `Float32Array` using explicit `DataView.getFloat32(offset, true)`.
 * Fails closed (`NetworkError`) on truncated, oversized, or non-finite buffers.
 */
export function decodeTensorF32Le(buffer: ArrayBuffer | ArrayBufferView): Float32Array {
  const view =
    buffer instanceof ArrayBuffer
      ? new DataView(buffer)
      : new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  if (view.byteLength !== TENSOR_F32LE_BYTES) {
    throw new NetworkError(
      `Invalid f32le tensor byte length: expected ${TENSOR_F32LE_BYTES} bytes (16 float32), got ${view.byteLength}.`,
    );
  }

  const out = new Float32Array(TENSOR_FLOAT_COUNT);
  for (let i = 0; i < TENSOR_FLOAT_COUNT; i += 1) {
    const val = view.getFloat32(i * 4, true);
    if (!Number.isFinite(val)) {
      throw new NetworkError(`Invalid non-finite float32 value at tensor index ${i}.`);
    }
    out[i] = val;
  }
  return out;
}

/**
 * Encodes a 16-float observation vector into 64-byte little-endian `Uint8Array` (`f32le`).
 */
export function encodeTensorF32Le(values: ArrayLike<number>): Uint8Array {
  if (values.length !== TENSOR_FLOAT_COUNT) {
    throw new RangeError(
      `Expected ${TENSOR_FLOAT_COUNT} floats for f32le encoding, got ${values.length}.`,
    );
  }
  const bytes = new Uint8Array(TENSOR_F32LE_BYTES);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < TENSOR_FLOAT_COUNT; i += 1) {
    const val = values[i]!;
    if (!Number.isFinite(val)) {
      throw new RangeError(`Non-finite float at index ${i}.`);
    }
    view.setFloat32(i * 4, val === 0 ? 0 : val, true);
  }
  return bytes;
}

/**
 * Deterministically derives the canonical `fnr.tensor.v1` 16-float observation tensor
 * and both `prop_action_mask` / `ecn_action_mask` from a compact gate payload.
 */
export function buildObservationTensorFromCompact(
  compact: CompactPairResponse,
): {
  observation: number[];
  prop_action_mask: ActionMaskTuple;
  ecn_action_mask: ActionMaskTuple;
} {
  const feedHealthy = compact.ok === true && compact.stale === false ? 1 : 0;
  const propSafe = feedHealthy === 1 && compact.prop_safe_to_trade === true ? 1 : 0;
  const ecnSafe = feedHealthy === 1 && compact.safe_to_trade === true ? 1 : 0;

  const rawBias = String(compact.direction_bias || '').toUpperCase();
  const dirBias = feedHealthy === 1 ? (rawBias === 'BUY' ? 1 : rawBias === 'SELL' ? -1 : 0) : 0;

  const impulseNorm =
    feedHealthy === 1 && typeof compact.impulse_level === 'number' && Number.isFinite(compact.impulse_level)
      ? clamp(compact.impulse_level / 4, 0, 1)
      : 0;

  const hasZ = typeof compact.surprise_z === 'number' && Number.isFinite(compact.surprise_z);
  const surpriseZPresent = hasZ ? 1 : 0;
  const rawTanh = hasZ ? Math.tanh(clamp(compact.surprise_z!, -5, 5) / 2.5) : 0;
  const surpriseZNorm = rawTanh === 0 ? 0 : rawTanh;

  const preNewsProximity =
    typeof compact.next_event_sec === 'number' &&
    Number.isFinite(compact.next_event_sec) &&
    compact.next_event_sec >= 0
      ? clamp(Math.exp(-compact.next_event_sec / 300), 0, 1)
      : 0;

  const vetoRemNorm =
    typeof compact.veto_remaining_sec === 'number' &&
    Number.isFinite(compact.veto_remaining_sec) &&
    compact.veto_remaining_sec > 0
      ? clamp(Math.log1p(compact.veto_remaining_sec) / LOG1P_3600, 0, 1)
      : 0;

  const propWaitNorm =
    typeof compact.prop_wait_sec === 'number' &&
    Number.isFinite(compact.prop_wait_sec) &&
    compact.prop_wait_sec > 0
      ? clamp(Math.log1p(compact.prop_wait_sec) / LOG1P_1800, 0, 1)
      : 0;

  const signalFreshness =
    typeof compact.signal_age_sec === 'number' &&
    Number.isFinite(compact.signal_age_sec) &&
    compact.signal_age_sec >= 0
      ? clamp(Math.exp(-compact.signal_age_sec / 1800), 0, 1)
      : 0;

  const statusUpper = String(compact.status || '').toUpperCase();
  const reasonNorm = String(compact.veto_reason || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_');

  let oneHotPreNews = 0;
  let oneHotWhipsaw = 0;
  let oneHotCollision = 0;
  let oneHotForeignNoise = 0;
  let oneHotToxicWindow = 0;

  if (statusUpper === 'PRE_NEWS' || reasonNorm.includes('PRE_NEWS')) {
    oneHotPreNews = 1;
  } else if (reasonNorm.includes('WHIPSAW')) {
    oneHotWhipsaw = 1;
  } else if (reasonNorm.includes('COLLISION')) {
    oneHotCollision = 1;
  } else if (reasonNorm.includes('FOREIGN')) {
    oneHotForeignNoise = 1;
  } else if (reasonNorm.includes('TOXIC')) {
    oneHotToxicWindow = 1;
  }

  return {
    observation: [
      feedHealthy,
      propSafe,
      ecnSafe,
      dirBias,
      impulseNorm,
      surpriseZNorm,
      surpriseZPresent,
      preNewsProximity,
      vetoRemNorm,
      propWaitNorm,
      signalFreshness,
      oneHotPreNews,
      oneHotWhipsaw,
      oneHotCollision,
      oneHotForeignNoise,
      oneHotToxicWindow,
    ],
    prop_action_mask: computeActionMask(feedHealthy, propSafe, dirBias),
    ecn_action_mask: computeActionMask(feedHealthy, ecnSafe, dirBias),
  };
}
