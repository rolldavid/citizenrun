import { SECOND_PASS_V1_INSTRUCTIONS } from './second-pass-v1.ts';

/** The line `second-pass-v2` adds after the fourth line of `second-pass-v1`. */
export const SECOND_PASS_CANDIDATES_LINE =
  'For a line that asks for candidate names, write one line per candidate the document names, each with its citation.';

const V1_LINES = SECOND_PASS_V1_INSTRUCTIONS.split('\n');

/**
 * Pass B's fixed instruction block from `second-pass-v2` (PIPE-second-pass): the v1 block with the
 * candidates line after its fourth line. Model input, not user-facing text.
 */
export const SECOND_PASS_V2_INSTRUCTIONS = [
  ...V1_LINES.slice(0, 4),
  SECOND_PASS_CANDIDATES_LINE,
  ...V1_LINES.slice(4),
].join('\n');

export const SECOND_PASS_V2_PROMPT_VERSION = 'second-pass-v2';
