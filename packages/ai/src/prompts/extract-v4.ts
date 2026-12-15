import { EXTRACT_V3_INSTRUCTIONS } from './extract-v3.ts';

/** The v1 line the candidates line follows. */
const SEVERAL_OFFICES_LINE =
  'If the text gives a value for several offices, report it once for each office it applies to.';

/** The line `extract-v4` adds after the several-offices line. */
export const SEVERAL_CANDIDATES_LINE =
  'If the text names several candidates or several vacant seats for one office, report each candidate as its own finding.';

/**
 * Pass A's fixed instruction block for notice pages from `extract-v4` (PIPE-ai-runner): the v3
 * block with the several-candidates line after the several-offices line, and the candidate name's
 * format line, nothing else. Model input, not user-facing text.
 */
export const EXTRACT_V4_INSTRUCTIONS = [
  EXTRACT_V3_INSTRUCTIONS.replace(
    SEVERAL_OFFICES_LINE,
    `${SEVERAL_OFFICES_LINE}\n${SEVERAL_CANDIDATES_LINE}`,
  ),
  "candidate_name: a candidate's full name as the text writes it, one finding per candidate",
].join('\n');

export const EXTRACT_V4_PROMPT_VERSION = 'extract-v4';
