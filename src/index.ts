/**
 * Official zero-dependency TypeScript / Node.js / Bun / Deno SDK for ForexNewsRadar.
 *
 * @module
 */

export {
  DEFAULT_BASE_URL,
  DEFAULT_PRE_NEWS_BUFFER_SEC,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_USER_AGENT,
  ForexNewsRadar,
  ForexNewsRadarClient,
  SDK_VERSION,
  board,
  check,
  checkBatch,
  feed,
  getClearance,
  getTensor,
  isPropSafe,
  isSafe,
  me,
  pair,
} from './client.ts';

export { verifyClearanceJwt } from './clearance.ts';

export {
  ACTION_LABELS,
  OBSERVATION_LABELS,
  TENSOR_F32LE_BYTES,
  TENSOR_FLOAT_COUNT,
  TENSOR_SCHEMA,
  buildObservationTensorFromCompact,
  decodeTensorF32Le,
  encodeTensorF32Le,
} from './tensor.ts';

export {
  ForexNewsRadarError,
  NetworkError,
  PairLockedError,
  RateLimitError,
  TokenExpiredError,
} from './errors.ts';

export type {
  ForexNewsRadarErrorOptions,
  PairLockedErrorOptions,
  RateLimitErrorOptions,
  TokenExpiredErrorOptions,
} from './errors.ts';

export {
  CANONICAL_PAIRS,
  HIP3_ALIAS_MAP,
  isCanonicalPair,
  isHip3Alias,
  normalizeSymbol,
} from './symbols.ts';
export type { CanonicalPair } from './symbols.ts';

export {
  ANTHROPIC_TOOLS,
  CORE_TOOL_SPECS,
  GEMINI_FUNCTION_DECLARATIONS,
  OPENAI_TOOLS,
  executeToolCall,
} from './tools.ts';

export type {
  AnthropicToolDefinition,
  CoreToolSpec,
  ForexNewsRadarToolName,
  GeminiFunctionDeclaration,
  JsonObjectSchema,
  JsonSchemaProperty,
  OpenAIFunctionTool,
} from './tools.ts';

export type {
  AccessTier,
  ActionMaskTuple,
  AgentGuidance,
  BatchCheckOptions,
  BatchGateResponse,
  BoardAuthSummary,
  BoardFilter,
  BoardOptions,
  BoardPairLive,
  BoardPairRow,
  BoardResponse,
  CheckOptions,
  ClearanceClaims,
  ClearanceJwtHeader,
  ClearanceOptions,
  ClearanceResponse,
  ClearanceVerificationResult,
  ClosedTrade,
  CompactPairResponse,
  DirectionBias,
  DoctorCheckItem,
  DoctorReport,
  DriftPhase,
  Ed25519Jwk,
  EventTier,
  FeedActiveVeto,
  FeedMatrixRow,
  FeedParams,
  FeedRelease,
  ForexNewsRadarClientOptions,
  GateCheckResult,
  ImpulseStrength,
  JwksResponse,
  LiveState,
  MacroCurrency,
  MacroFeedResponse,
  MeEntitlement,
  MeRateLimit,
  MeResponse,
  PairDetailResponse,
  PairImpact,
  PairOptions,
  PairRelease,
  PairStatus,
  PropHoldPhase,
  RadarHealth,
  RecommendedAction,
  ReleaseLifecycle,
  ReplayCatalogResponse,
  ReplayOptions,
  ReplayScenarioSummary,
  StrategyActivity,
  TensorEncoding,
  TensorOptions,
  TensorResponse,
  UpcomingCatalyst,
  VerifyClearanceJwtOptions,
  X402Hint,
} from './types.ts';
