/**
 * Errors of the AI client. Each carries a static message and fixed fields: the provider's message
 * text can echo request content, so it is read only to classify and never copied (D-283).
 */
import { APIConnectionError, APIError, APIUserAbortError } from '@anthropic-ai/sdk';

export type UsageLimitScope = 'workspace' | 'organization' | 'tier' | 'credit_balance';

/** The provider refused for a spend limit: a normal state, never retried (D-283). */
export class UsageLimitError extends Error {
  readonly scope: UsageLimitScope;

  constructor(scope: UsageLimitScope) {
    super(`AI usage limit reached: ${scope}`);
    this.name = 'UsageLimitError';
    this.scope = scope;
  }
}

/** Any other failed provider call. `status` is null when no HTTP response arrived. */
export class ProviderError extends Error {
  readonly status: number | null;
  readonly retryable: boolean;
  readonly errorType: string | null;

  constructor(status: number | null, retryable: boolean, errorType: string | null) {
    super(
      status === null
        ? 'AI provider call failed without a response'
        : `AI provider call failed with status ${String(status)}`,
    );
    this.name = 'ProviderError';
    this.status = status;
    this.retryable = retryable;
    this.errorType = errorType;
  }
}

/** A cost was asked for a model with no price card (D-282). */
export class UnknownModelPrice extends Error {
  constructor() {
    super('No price card for this model');
    this.name = 'UnknownModelPrice';
  }
}

// Matched at the start of the provider's message only: further on it can echo request content.
const WORKSPACE_LIMIT = 'You have reached your specified workspace API usage limits';
const ORGANIZATION_LIMIT = 'You have reached your specified API usage limits';
const TIER_LIMIT_CODE = 'enforced_spend_limit_reached';
const CREDIT_BALANCE_LOW = 'Your credit balance is too low to access the Anthropic API';

function nestedErrorField(outer: unknown, field: 'message' | 'type' | 'code'): string {
  if (typeof outer !== 'object' || outer === null) {
    return '';
  }
  const inner = (outer as { readonly error?: unknown }).error;
  const record =
    typeof inner === 'object' && inner !== null
      ? (inner as Readonly<Record<string, unknown>>)
      : (outer as Readonly<Record<string, unknown>>);
  const value = record[field];
  return typeof value === 'string' ? value : '';
}

/** True when the provider rejected the API key as wrong or revoked (401 or 403). */
export function isAuthFailure(err: unknown): err is ProviderError {
  return err instanceof ProviderError && (err.status === 401 || err.status === 403);
}

/** True when the provider answered 404 (the batch does not exist in this workspace). */
export function isNotFoundError(err: unknown): err is ProviderError {
  return err instanceof ProviderError && err.status === 404;
}

/** True when a provider call failed without an HTTP response (timeout / dropped connection). */
export function isTimeoutError(err: unknown): err is ProviderError {
  return err instanceof ProviderError && err.status === null && err.retryable;
}

/** Maps an error thrown by the SDK to a usage-limit error or a provider error (D-283). */
export function classifyProviderError(err: unknown): UsageLimitError | ProviderError {
  if (err instanceof UsageLimitError || err instanceof ProviderError) {
    return err;
  }
  if (err instanceof APIUserAbortError) {
    return new ProviderError(null, false, null);
  }
  if (err instanceof APIConnectionError) {
    return new ProviderError(null, true, null);
  }
  if (!(err instanceof APIError) || typeof err.status !== 'number') {
    return new ProviderError(null, false, null);
  }
  const status = err.status;
  const rawBody: unknown = err.error;
  const errorType =
    typeof err.type === 'string' ? err.type : nestedErrorField(rawBody, 'type') || null;
  const message =
    typeof err.apiMessage === 'string' ? err.apiMessage : nestedErrorField(rawBody, 'message');
  const errorCode =
    typeof err.errorCode === 'string' ? err.errorCode : nestedErrorField(rawBody, 'code');

  if (status === 400) {
    if (message.startsWith(WORKSPACE_LIMIT)) {
      return new UsageLimitError('workspace');
    }
    if (message.startsWith(ORGANIZATION_LIMIT)) {
      return new UsageLimitError('organization');
    }
  }
  if (status === 429 && errorCode === TIER_LIMIT_CODE) {
    return new UsageLimitError('tier');
  }
  if (
    (status >= 400 && status < 500 && message.startsWith(CREDIT_BALANCE_LOW)) ||
    (status === 402 && errorType === 'billing_error')
  ) {
    return new UsageLimitError('credit_balance');
  }
  const retryable = status === 429 || status >= 500;
  return new ProviderError(status, retryable, errorType);
}
