/**
 * Errors of the AI client. Each carries a static message and fixed fields: the provider's message
 * text can echo request content, so it is read only to classify and never copied (D-283).
 */
import { APIConnectionError, APIError, APIUserAbortError } from '@anthropic-ai/sdk';

export type UsageLimitScope = 'workspace' | 'organization' | 'tier';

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

const WORKSPACE_LIMIT = 'You have reached your specified workspace API usage limits';
const ORGANIZATION_LIMIT = 'You have reached your specified API usage limits';
const TIER_LIMIT_CODE = 'enforced_spend_limit_reached';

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
  const errorType = typeof err.type === 'string' ? err.type : null;
  const message = typeof err.apiMessage === 'string' ? err.apiMessage : '';
  if (status === 400 && errorType === 'invalid_request_error') {
    if (message.startsWith(WORKSPACE_LIMIT)) {
      return new UsageLimitError('workspace');
    }
    if (message.startsWith(ORGANIZATION_LIMIT)) {
      return new UsageLimitError('organization');
    }
  }
  if (status === 429 && err.errorCode === TIER_LIMIT_CODE) {
    return new UsageLimitError('tier');
  }
  const retryable = status === 429 || status >= 500;
  return new ProviderError(status, retryable, errorType);
}
