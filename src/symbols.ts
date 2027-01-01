/**
 * Broker and venue symbol normalization for ForexNewsRadar's 18 FX & Metals instruments,
 * including MT4/MT5/cTrader suffixes and Hyperliquid HIP-3 builder-DEX perpetual aliases
 * (`xyz:GOLD`, `xyz:SILVER`, `xyz:EURUSD`, `xyz:USDJPY`, `xyz:XAU-PERP`, `flx:`, `km:`, `vntl:`, `hyna:`, `hl:`).
 */

export const CANONICAL_PAIRS: readonly [
  'EURUSD',
  'XAUUSD',
  'GBPUSD',
  'USDJPY',
  'XAGUSD',
  'EURJPY',
  'GBPJPY',
  'AUDUSD',
  'USDCAD',
  'USDCHF',
  'NZDUSD',
  'EURAUD',
  'GBPAUD',
  'CADJPY',
  'AUDJPY',
  'NZDJPY',
  'CHFJPY',
  'EURCHF',
] = Object.freeze([
  'EURUSD',
  'XAUUSD',
  'GBPUSD',
  'USDJPY',
  'XAGUSD',
  'EURJPY',
  'GBPJPY',
  'AUDUSD',
  'USDCAD',
  'USDCHF',
  'NZDUSD',
  'EURAUD',
  'GBPAUD',
  'CADJPY',
  'AUDJPY',
  'NZDJPY',
  'CHFJPY',
  'EURCHF',
] as const);

export type CanonicalPair = (typeof CANONICAL_PAIRS)[number];

/**
 * Canonical mapping for Hyperliquid HIP-3 (`trade.xyz`) TradFi FX & Metals perpetuals.
 */
export const HIP3_ALIAS_MAP: Readonly<Record<string, CanonicalPair>> = Object.freeze({
  'xyz:GOLD': 'XAUUSD',
  'xyz:XAUUSD': 'XAUUSD',
  'xyz:XAU': 'XAUUSD',
  'xyz:SILVER': 'XAGUSD',
  'xyz:XAGUSD': 'XAGUSD',
  'xyz:XAG': 'XAGUSD',
  'xyz:EURUSD': 'EURUSD',
  'xyz:USDJPY': 'USDJPY',
  'xyz:GBPUSD': 'GBPUSD',
  'xyz:AUDUSD': 'AUDUSD',
  'xyz:USDCAD': 'USDCAD',
  'xyz:USDCHF': 'USDCHF',
  'xyz:NZDUSD': 'NZDUSD',
  'xyz:EURJPY': 'EURJPY',
  'xyz:GBPJPY': 'GBPJPY',
});

const CANONICAL_SET: ReadonlySet<string> = new Set<string>(CANONICAL_PAIRS);
const METALS_ALIAS_MAP: Readonly<Record<string, CanonicalPair>> = Object.freeze({
  GOLD: 'XAUUSD',
  SPOTGOLD: 'XAUUSD',
  XAU: 'XAUUSD',
  SILVER: 'XAGUSD',
  SPOTSILVER: 'XAGUSD',
  XAG: 'XAGUSD',
});

// Crypto stablecoin quotes (reject EURUSDT, XAUUSDT, uppercase GBPUSDC; allow cent-account EURUSDc / XAUUSDc)
const CRYPTO_STABLE_RE = /(?:USDT|BUSD|TUSD)$/i;
const CRYPTO_USDC_RE = /USDC$/;
const HIP3_DEX_PREFIX_RE = /^(?:xyz|flx|km|vntl|hyna|hl):(.+)$/i;
const HIP3_PERP_SUFFIX_RE = /[-_]PERP$/i;
const SEP_SUFFIX_RE =
  /(?:[._\-+#](?:pro|raw|sim|ecn|std|stp|ndd|mini|micro|cent|cash|spot|fx|sb|zero|prime|vip|r|e|p|s|x|i|m|c|a|b|z)|[+#])$/i;
const PAIR_EXACT_RE =
  /^([A-Z]{6})(?:micro|mini|std|pro|raw|ecn|stp|sb|m|i|r|e|p|s|x|c)?$/i;
const PAIR_PREFIXED_RE =
  /^[mice]([A-Z]{6})(?:micro|mini|std|pro|raw|ecn|stp|sb|m|i|r|e|p|s|x|c)?$/i;
const METAL_TOKEN_RE =
  /^[mice]?(GOLD|XAU|SILVER|XAG)(?:[/_\-.]?USD)?(?:micro|mini|std|pro|raw|ecn|stp|sb|m|i|c)?$/i;

/**
 * Returns true if `symbol` is one of the 18 canonical ForexNewsRadar instruments.
 */
export function isCanonicalPair(symbol: string): symbol is CanonicalPair {
  return CANONICAL_SET.has(symbol);
}

/**
 * Returns true if `rawSymbol` is a recognized Hyperliquid HIP-3 builder-DEX (`xyz:`, `flx:`, etc.) FX/Metals alias.
 */
export function isHip3Alias(rawSymbol: string): boolean {
  const trimmed = String(rawSymbol ?? '').trim();
  const m = HIP3_DEX_PREFIX_RE.exec(trimmed);
  if (!m?.[1]) return false;
  const innerRaw = m[1].trim();
  if (!innerRaw || innerRaw.includes(':')) return false;
  const innerNoPerp = innerRaw.replace(HIP3_PERP_SUFFIX_RE, '');
  const innerAlnum = innerNoPerp.replace(/[^A-Za-z0-9]/g, '');
  if (!innerAlnum || /USD[CT]$/i.test(innerAlnum)) return false;
  const innerCompact = innerNoPerp
    .replace(/^([A-Za-z]{3})[/\-_.]([A-Za-z]{3})$/, '$1$2')
    .toUpperCase();
  return CANONICAL_SET.has(innerCompact) || Object.prototype.hasOwnProperty.call(METALS_ALIAS_MAP, innerCompact);
}

/**
 * Normalizes broker-formatted FX and Metals symbols (`EURUSD.pro`, `XAUUSDm`, `mEURUSD`,
 * `iXAUUSD.raw`, `GOLD`, `SILVER`, `EUR/USD`) and Hyperliquid HIP-3 builder-DEX perpetuals
 * (`xyz:GOLD`, `xyz:SILVER`, `xyz:XAU-PERP`, `xyz:EURUSD`, `xyz:USDJPY`) into canonical 6-letter codes.
 *
 * Strictly avoids false-mapping equity tickers (`GOLD.US`), non-USD metal crosses
 * (`GOLDEUR`, `EURGBP`), or crypto tickers (`BTCUSD`, `xyz:BTC`, `EURUSDT`, `GBPUSDC`).
 */
export function normalizeSymbol(rawSymbol: string): string {
  const raw = String(rawSymbol ?? '').trim();
  if (!raw) return '';

  const rawAlnumCase = raw.replace(/[^A-Za-z0-9]/g, '');
  if (CRYPTO_USDC_RE.test(rawAlnumCase)) {
    return rawAlnumCase.toUpperCase();
  }

  // Hyperliquid HIP-3 builder-DEX colon-prefixed namespaces (1:1 parity with src/constants.js)
  const hip3Match = HIP3_DEX_PREFIX_RE.exec(raw);
  if (hip3Match?.[1]) {
    const innerRaw = hip3Match[1].trim();
    const innerNoPerp = innerRaw.replace(HIP3_PERP_SUFFIX_RE, '');
    const innerAlnum = innerNoPerp.replace(/[^A-Za-z0-9]/g, '');
    if (!innerRaw || innerRaw.includes(':') || !innerAlnum || /USD[CT]$/i.test(innerAlnum)) {
      return rawAlnumCase.toUpperCase();
    }
    const innerCompact = innerNoPerp
      .replace(/^([A-Za-z]{3})[/\-_.]([A-Za-z]{3})$/, '$1$2')
      .toUpperCase();
    if (CANONICAL_SET.has(innerCompact)) return innerCompact;
    const metal = METALS_ALIAS_MAP[innerCompact];
    if (metal) return metal;
    return rawAlnumCase.toUpperCase();
  }

  const alnumFallback = rawAlnumCase.toUpperCase();
  if (!alnumFallback) return '';

  if (CRYPTO_STABLE_RE.test(alnumFallback)) {
    return alnumFallback;
  }

  let token = raw.replace(/^[#$@!.]+/, '');
  for (;;) {
    const stripped = token.replace(SEP_SUFFIX_RE, '');
    if (stripped === token) break;
    token = stripped;
  }

  const collapsed = token.replace(
    /^([mice]?(?:GOLD|SILVER|[A-Za-z]{3}))[/_\-.](USD|[A-Za-z]{3}(?:[A-Za-z]*)?)$/i,
    '$1$2',
  );

  if (/[^A-Za-z0-9]/.test(collapsed)) {
    return alnumFallback;
  }

  const exactMatch = PAIR_EXACT_RE.exec(collapsed);
  if (exactMatch?.[1]) {
    const candidate = exactMatch[1].toUpperCase();
    if (CANONICAL_SET.has(candidate)) return candidate;
  }

  const prefixedMatch = PAIR_PREFIXED_RE.exec(collapsed);
  if (prefixedMatch?.[1]) {
    const candidate = prefixedMatch[1].toUpperCase();
    if (CANONICAL_SET.has(candidate)) return candidate;
  }

  const metalMatch = METAL_TOKEN_RE.exec(collapsed);
  if (metalMatch?.[1]) {
    const root = metalMatch[1].toUpperCase();
    if (root === 'GOLD' || root === 'XAU') return 'XAUUSD';
    if (root === 'SILVER' || root === 'XAG') return 'XAGUSD';
  }

  return alnumFallback;
}
