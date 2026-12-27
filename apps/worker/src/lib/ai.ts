import { createScreeningClient } from '@citizenrun/ai';
import type { ScreeningClient } from '@citizenrun/ai';
import type { Logger } from '@citizenrun/shared';
import type { WorkerEnv } from '../env.ts';
import { OUTBOUND_TIMEOUT_MS, workerUserAgent } from './outbound-fetch.ts';

/**
 * The worker's screening client (D-283, D-557): null while ANTHROPIC_API_KEY is unset, which only
 * local and ci allow; otherwise built from configuration alone. ANTHROPIC_API_KEY_2 is an
 * optional second key, asked in the order of AI_KEY_ORDER (D-1155). Logs `ai.client` once with the
 * mode, `ai.key_resting` for a key that rests and `ai.key_rejected` for one the provider rejects;
 * both name the key 1 or 2, never by a value.
 */
export function createWorkerAi(
  env: WorkerEnv,
  logger: Logger,
  deps: { create?: typeof createScreeningClient } = {},
): ScreeningClient | null {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (apiKey === null) {
    logger.info('ai.client', { mode: 'none' });
    return null;
  }
  const create = deps.create ?? createScreeningClient;
  // The same key twice is one key.
  const secondApiKey = env.ANTHROPIC_API_KEY_2 === apiKey ? null : env.ANTHROPIC_API_KEY_2;
  const client = create({
    apiKey,
    userAgent: workerUserAgent(),
    timeoutMs: OUTBOUND_TIMEOUT_MS.anthropic,
    ...(secondApiKey === null
      ? {}
      : {
          secondApiKey,
          keyOrder: env.AI_KEY_ORDER,
          onKeyRest: ({ key, reason }) => {
            logger.warn('ai.key_resting', { key, reason });
          },
          onKeyRejected: (key) => {
            logger.warn('ai.key_rejected', { key });
          },
        }),
  });
  logger.info('ai.client', {
    mode: 'anthropic',
    ...(secondApiKey === null ? {} : { keys: 2, first: env.AI_KEY_ORDER[0] }),
  });
  return client;
}
