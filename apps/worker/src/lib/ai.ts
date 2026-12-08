import { createScreeningClient } from '@citizenrun/ai';
import type { ScreeningClient } from '@citizenrun/ai';
import type { Logger } from '@citizenrun/shared';
import type { WorkerEnv } from '../env.ts';
import { OUTBOUND_TIMEOUT_MS, workerUserAgent } from './outbound-fetch.ts';

/**
 * The worker's screening client (D-283, D-557): null while ANTHROPIC_API_KEY is unset, which only
 * local and ci allow; otherwise built from configuration alone. Logs `ai.client` once with the
 * mode, never the key.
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
  const client = create({
    apiKey,
    userAgent: workerUserAgent(),
    timeoutMs: OUTBOUND_TIMEOUT_MS.anthropic,
  });
  logger.info('ai.client', { mode: 'anthropic' });
  return client;
}
