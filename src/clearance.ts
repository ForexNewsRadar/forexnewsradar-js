/**
 * Zero-dependency WebCrypto Ed25519 verifier for ForexNewsRadar short-TTL
 * Pre-Trade Clearance Capabilities (`GET /api/v1/clearance/:symbol`).
 *
 * Strictly enforces:
 * - Compact JWS 3-part format (`header.payload.signature`)
 * - Algorithm allowlist `alg === "EdDSA"` (blocks `alg: "none"` and HMAC confusion)
 * - Public OKP Ed25519 key lookup from `/.well-known/jwks.json`
 * - Cryptographic signature verification via `crypto.subtle.verify('Ed25519', ...)`
 * - Mandatory expiration (`exp`) and `nbf` enforcement (fail-closed)
 * - Optional symbol, issuer, `agent_checksum`, and `prop_safe_to_trade` assertions
 */

import { normalizeSymbol } from './symbols.ts';
import type {
  ClearanceClaims,
  ClearanceJwtHeader,
  ClearanceVerificationResult,
  Ed25519Jwk,
  JwksResponse,
  VerifyClearanceJwtOptions,
} from './types.ts';

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

function base64UrlToBytes(segment: string): Uint8Array | null {
  if (!segment || !BASE64URL_RE.test(segment)) return null;
  const padded =
    segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (segment.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

function parseJsonSegment<T>(segment: string): T | null {
  const bytes = base64UrlToBytes(segment);
  if (!bytes) return null;
  try {
    const parsed: unknown = JSON.parse(TEXT_DECODER.decode(bytes));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

function isEd25519Jwk(candidate: unknown): candidate is Ed25519Jwk {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return false;
  }
  const obj = candidate as Record<string, unknown>;
  return (
    obj.kty === 'OKP' &&
    obj.crv === 'Ed25519' &&
    typeof obj.x === 'string' &&
    obj.x.length > 0
  );
}

function selectPublicJwk(
  jwksOrJwk: JwksResponse | Ed25519Jwk | readonly Ed25519Jwk[],
  kid: string | undefined,
): Ed25519Jwk | null {
  let keys: readonly unknown[];
  if (Array.isArray(jwksOrJwk)) {
    keys = jwksOrJwk;
  } else if (isEd25519Jwk(jwksOrJwk)) {
    if (kid && jwksOrJwk.kid && jwksOrJwk.kid !== kid) return null;
    return jwksOrJwk;
  } else if (
    typeof jwksOrJwk === 'object' &&
    jwksOrJwk !== null &&
    Array.isArray((jwksOrJwk as JwksResponse).keys)
  ) {
    keys = (jwksOrJwk as JwksResponse).keys;
  } else {
    return null;
  }

  const edKeys = keys.filter(isEd25519Jwk);
  if (edKeys.length === 0) return null;
  if (kid) {
    return edKeys.find((k) => k.kid === kid) ?? null;
  }
  return edKeys[0] ?? null;
}

function failResult(
  reason: string,
  extra: Partial<ClearanceVerificationResult> = {},
): ClearanceVerificationResult {
  return {
    valid: false,
    reason,
    kid: extra.kid ?? null,
    alg: extra.alg ?? null,
    header: extra.header ?? null,
    payload: extra.payload ?? null,
    expired: extra.expired ?? false,
    expiresAt: extra.expiresAt ?? null,
    remainingSec: extra.remainingSec ?? null,
    allowedToOpenTrade: false,
  };
}

/**
 * Verifies a ForexNewsRadar Ed25519 Pre-Trade Clearance JWT offline using WebCrypto (`crypto.subtle`).
 * Never throws on malformed, tampered, or expired tokens — always fails closed (`valid: false`).
 */
export async function verifyClearanceJwt(
  jwt: string,
  jwks: JwksResponse | Ed25519Jwk | readonly Ed25519Jwk[],
  options: VerifyClearanceJwtOptions = {},
): Promise<ClearanceVerificationResult> {
  if (typeof jwt !== 'string' || !jwt.trim()) {
    return failResult('missing_jwt');
  }

  const parts = jwt.trim().split('.');
  if (parts.length !== 3) {
    return failResult('malformed_jwt_segments');
  }

  const headerB64 = parts[0]!;
  const payloadB64 = parts[1]!;
  const sigB64 = parts[2]!;

  const header = parseJsonSegment<ClearanceJwtHeader>(headerB64);
  if (!header || typeof header.alg !== 'string') {
    return failResult('malformed_jwt_header');
  }

  const kid = typeof header.kid === 'string' && header.kid.length > 0 ? header.kid : null;
  if (header.alg !== 'EdDSA') {
    return failResult('unsupported_jwt_alg', { alg: header.alg, kid, header });
  }
  if (header.typ !== undefined && header.typ !== 'fnr-clearance+jwt' && header.typ !== 'JWT') {
    return failResult('invalid_jwt_typ', { alg: header.alg, kid, header });
  }

  const payload = parseJsonSegment<ClearanceClaims>(payloadB64);
  if (!payload || typeof payload.symbol !== 'string') {
    return failResult('malformed_jwt_payload', { alg: header.alg, kid, header });
  }

  const sigBytes = base64UrlToBytes(sigB64);
  if (!sigBytes || sigBytes.length !== 64) {
    return failResult('invalid_ed25519_signature_length', {
      alg: header.alg,
      kid,
      header,
      payload,
    });
  }

  const matchedJwk = selectPublicJwk(jwks, kid ?? undefined);
  if (!matchedJwk) {
    return failResult('signing_key_not_found', { alg: header.alg, kid, header, payload });
  }

  let cryptoKey: CryptoKey;
  try {
    const publicOnly: JsonWebKey = {
      kty: 'OKP',
      crv: 'Ed25519',
      x: matchedJwk.x,
    };
    cryptoKey = await globalThis.crypto.subtle.importKey(
      'jwk',
      publicOnly,
      { name: 'Ed25519' },
      false,
      ['verify'],
    );
  } catch {
    return failResult('public_key_import_failed', { alg: header.alg, kid, header, payload });
  }

  const signingInput = TEXT_ENCODER.encode(`${headerB64}.${payloadB64}`);
  let sigOk = false;
  try {
    sigOk = await globalThis.crypto.subtle.verify(
      { name: 'Ed25519' },
      cryptoKey,
      sigBytes as unknown as BufferSource,
      signingInput,
    );
  } catch {
    return failResult('signature_verify_error', { alg: header.alg, kid, header, payload });
  }

  if (!sigOk) {
    return failResult('invalid_signature', { alg: header.alg, kid, header, payload });
  }

  const nowSec =
    typeof options.nowSec === 'number' && Number.isFinite(options.nowSec)
      ? Math.floor(options.nowSec)
      : Math.floor(Date.now() / 1000);
  const skewSec =
    typeof options.clockSkewSec === 'number' && Number.isFinite(options.clockSkewSec)
      ? Math.max(0, Math.floor(options.clockSkewSec))
      : 5;

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    return failResult('missing_exp_claim', { alg: header.alg, kid, header, payload });
  }

  const expiresAt = new Date(payload.exp * 1000).toISOString();
  const remainingSec = Math.floor(payload.exp - nowSec);
  if (nowSec >= payload.exp + skewSec) {
    return failResult('token_expired', {
      alg: header.alg,
      kid,
      header,
      payload,
      expired: true,
      expiresAt,
      remainingSec: 0,
    });
  }

  if (
    typeof payload.nbf === 'number' &&
    Number.isFinite(payload.nbf) &&
    nowSec + skewSec < payload.nbf
  ) {
    return failResult('token_not_yet_valid', {
      alg: header.alg,
      kid,
      header,
      payload,
      expiresAt,
      remainingSec: Math.max(0, remainingSec),
    });
  }

  if (options.expectedSymbol) {
    const expectedNorm = normalizeSymbol(options.expectedSymbol);
    const actualNorm = normalizeSymbol(payload.symbol);
    if (!expectedNorm || actualNorm !== expectedNorm) {
      return failResult('symbol_mismatch', {
        alg: header.alg,
        kid,
        header,
        payload,
        expiresAt,
        remainingSec: Math.max(0, remainingSec),
      });
    }
  }

  if (options.expectedIssuer && payload.iss !== options.expectedIssuer) {
    return failResult('issuer_mismatch', {
      alg: header.alg,
      kid,
      header,
      payload,
      expiresAt,
      remainingSec: Math.max(0, remainingSec),
    });
  }

  if (
    options.expectedAgentChecksum &&
    payload.agent_checksum !== options.expectedAgentChecksum
  ) {
    return failResult('agent_checksum_mismatch', {
      alg: header.alg,
      kid,
      header,
      payload,
      expiresAt,
      remainingSec: Math.max(0, remainingSec),
    });
  }

  const statusUpper = String(payload.status || 'VETO').toUpperCase();
  const notStale = payload.stale !== true && payload.feed_healthy !== false;
  const propSafe = payload.prop_safe_to_trade === true;
  const rawSafe = payload.safe_to_trade === true;
  const explicitAllowed =
    typeof payload.allowed_to_open_trade === 'boolean'
      ? payload.allowed_to_open_trade
      : payload.prop_account === false
        ? rawSafe
        : propSafe;

  const allowedToOpenTrade =
    notStale &&
    explicitAllowed &&
    statusUpper !== 'VETO' &&
    statusUpper !== 'PRE_NEWS' &&
    (!options.requirePropSafe || propSafe);

  if (options.requirePropSafe && !propSafe) {
    return failResult('prop_safe_required', {
      alg: header.alg,
      kid,
      header,
      payload,
      expiresAt,
      remainingSec: Math.max(0, remainingSec),
    });
  }

  return {
    valid: true,
    reason: null,
    kid,
    alg: header.alg,
    header,
    payload,
    expired: false,
    expiresAt,
    remainingSec: Math.max(0, remainingSec),
    allowedToOpenTrade,
  };
}
