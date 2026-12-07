import { EXTRACT_V1_INSTRUCTIONS } from './extract-v1.ts';

/**
 * Pass A's fixed instruction block for notice and roster pages (PIPE-ai-runner):
 * the v1 block and the new field's format line, nothing else. Model input, not user-facing text.
 */
export const EXTRACT_V2_INSTRUCTIONS = [
  EXTRACT_V1_INSTRUCTIONS,
  'vacant_seats: integer: seats the page says are vacant now',
].join('\n');

export const EXTRACT_V2_PROMPT_VERSION = 'extract-v2';
