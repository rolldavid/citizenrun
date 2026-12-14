import { EXTRACT_V2_INSTRUCTIONS } from './extract-v2.ts';

/**
 * Pass A's fixed instruction block for notice and roster pages from `extract-v3` (PIPE-ai-runner):
 * the v2 block and the format lines of a holder's seat and term end, nothing else. Model input,
 * not user-facing text.
 */
export const EXTRACT_V3_INSTRUCTIONS = [
  EXTRACT_V2_INSTRUCTIONS,
  'holder_seat: the seat, district or position label the page gives one current holder, at most 60 characters; the quote names the holder',
  "holder_term_end: YYYY-MM-DD, or YYYY-MM when the page gives no day: the end of one current holder's term as written; the quote names the holder and the year",
].join('\n');

export const EXTRACT_V3_PROMPT_VERSION = 'extract-v3';
