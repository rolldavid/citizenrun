import {
  AI_MODEL,
  SCREEN_CATEGORIES,
  SCREEN_KINDS,
  ScreenAbortedError,
  ScreenKindError,
  reserveForScreen,
  screenCostMicroUsd,
} from '@citizenrun/ai';
import type {
  AiUsage,
  ScreenCategory,
  ScreenFailure,
  ScreenKind,
  ScreenPhotoInput,
  ScreenResult,
  ScreenTextInput,
  ScreeningClient,
} from '@citizenrun/ai';
import { UnexpectedOutboundCall } from './outbound.ts';

/** What one scripted screening call answers, as the provider would behave (TEST-fake-ai). */
export type FakeScreenOutcome =
  | 'allow'
  | `hold:${ScreenCategory}`
  | 'refusal'
  | 'max_tokens'
  | 'schema_error'
  | 'timeout'
  | 'budget_limit';

/** One screening request as the fake recorded it; a photo's bytes are never kept. */
export type FakeScreenRequest =
  | { type: 'text'; kind: ScreenKind; text: string; parentCaption: string | null }
  | { type: 'photo'; width: number; height: number; byteLength: number };

// The usage of every outcome that stands for a response the provider billed.
const FIXTURE_USAGE: AiUsage = {
  inputTokens: 1200,
  outputTokens: 40,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 1000,
};

const PROVIDER_HOST = 'api.anthropic.com';

const CATEGORY_SET: ReadonlySet<string> = new Set(SCREEN_CATEGORIES);

function isCategory(value: string): value is ScreenCategory {
  return CATEGORY_SET.has(value);
}

function billed(
  status: 'refused' | 'error',
  failure: ScreenFailure,
): Extract<ScreenResult, { status: 'refused' | 'error' | 'budget' }> {
  return {
    status,
    failure,
    usage: { ...FIXTURE_USAGE },
    costMicroUsd: screenCostMicroUsd(FIXTURE_USAGE),
  };
}

type HoldOutcome = Extract<FakeScreenOutcome, `hold:${string}`>;

function isHold(outcome: FakeScreenOutcome): outcome is HoldOutcome {
  return outcome.startsWith('hold:');
}

/** A held verdict with its category; `hold:none` is an invalid verdict, as the client reads it. */
function holdResult(outcome: HoldOutcome): ScreenResult {
  const category = outcome.slice('hold:'.length);
  if (!isCategory(category) || category === 'none') {
    return billed('error', 'invalid_verdict');
  }
  return {
    status: 'ok',
    verdict: { decision: 'hold', category, reason: `fixture: ${category}` },
    usage: { ...FIXTURE_USAGE },
    costMicroUsd: screenCostMicroUsd(FIXTURE_USAGE),
  };
}

/** The result the real client gives for the provider behaviour an outcome names. */
function resultOf(outcome: FakeScreenOutcome): ScreenResult {
  if (isHold(outcome)) {
    return holdResult(outcome);
  }
  switch (outcome) {
    case 'allow':
      return {
        status: 'ok',
        verdict: { decision: 'allow', category: 'none', reason: 'fixture: no rule broken' },
        usage: { ...FIXTURE_USAGE },
        costMicroUsd: screenCostMicroUsd(FIXTURE_USAGE),
      };
    case 'refusal':
      return billed('refused', 'refusal');
    case 'max_tokens':
      return billed('error', 'max_tokens');
    case 'schema_error':
      return billed('error', 'schema');
    case 'timeout':
      return { status: 'error', failure: 'timeout', usage: null, costMicroUsd: 0 };
    case 'budget_limit':
      return { status: 'budget', failure: 'workspace_limit', usage: null, costMicroUsd: 0 };
  }
}

/**
 * The worker's AI dependency in tests (TEST-fake-ai): speaks the screening client's interface,
 * never the SDK. A text takes its scripted outcome, else the default; a photo takes the photo
 * outcome, else the default. A request with no outcome to take is recorded and then throws
 * UnexpectedOutboundCall, so an unplanned call fails its test.
 */
export class FakeAi implements ScreeningClient {
  readonly model: string = AI_MODEL;
  readonly screenRequests: FakeScreenRequest[] = [];
  private readonly scripts = new Map<string, FakeScreenOutcome>();
  private defaultOutcome: FakeScreenOutcome | null;
  private photoOutcome: FakeScreenOutcome | null;

  constructor(
    options: { defaultOutcome?: FakeScreenOutcome; photoOutcome?: FakeScreenOutcome } = {},
  ) {
    this.defaultOutcome = options.defaultOutcome ?? null;
    this.photoOutcome = options.photoOutcome ?? null;
  }

  /** The outcome of every text request whose text equals `text`. */
  scriptText(text: string, outcome: FakeScreenOutcome): void {
    this.scripts.set(text, outcome);
  }

  setDefaultOutcome(outcome: FakeScreenOutcome): void {
    this.defaultOutcome = outcome;
  }

  setPhotoOutcome(outcome: FakeScreenOutcome): void {
    this.photoOutcome = outcome;
  }

  reserveMicroUsd(input: ScreenTextInput | ScreenPhotoInput): number {
    return reserveForScreen(input);
  }

  screenText(input: ScreenTextInput, options: { signal: AbortSignal }): Promise<ScreenResult> {
    // A message kind never reaches the provider, as in the real client.
    if (!(SCREEN_KINDS as readonly string[]).includes(input.kind)) {
      return Promise.reject(new ScreenKindError());
    }
    if (options.signal.aborted) {
      return Promise.reject(new ScreenAbortedError());
    }
    this.screenRequests.push({
      type: 'text',
      kind: input.kind,
      text: input.text,
      parentCaption: input.parentCaption,
    });
    return this.answer(this.scripts.get(input.text) ?? this.defaultOutcome);
  }

  screenPhoto(input: ScreenPhotoInput, options: { signal: AbortSignal }): Promise<ScreenResult> {
    if (options.signal.aborted) {
      return Promise.reject(new ScreenAbortedError());
    }
    this.screenRequests.push({
      type: 'photo',
      width: input.width,
      height: input.height,
      byteLength: input.jpeg.byteLength,
    });
    return this.answer(this.photoOutcome ?? this.defaultOutcome);
  }

  private answer(outcome: FakeScreenOutcome | null): Promise<ScreenResult> {
    if (outcome === null) {
      return Promise.reject(new UnexpectedOutboundCall(PROVIDER_HOST, 'POST'));
    }
    return Promise.resolve(resultOf(outcome));
  }
}
