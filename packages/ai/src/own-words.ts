/**
 * The `own_words` call kind (PIPE-own-words, PIPE-ai-label): one page published by a person or
 * their office or campaign, read for verbatim sentences stating the page owner's own position on
 * an issue. The page is the only input about the person (INV-72): the input has no field for a
 * name, party, office, vote or money.
 */
import { z } from 'zod';
import { EXTRACTION_MAX_TOKENS } from './config.ts';
import { escapeAttribute } from './labels.ts';
import { parseJsonOutput } from './messages.ts';
import { ownWordsFixedBlock } from './prompts/own-words-v1.ts';
import type { IssueLine } from './prompts/own-words-v1.ts';
import { assertWithinLimit, estimateTokens } from './tokens.ts';
import type { AiOutcome, AiRequest } from './types.ts';

export type { IssueLine } from './prompts/own-words-v1.ts';

/** The only fields an own-words request carries: the page and nothing else. */
export const OwnWordsInputSchema = z.strictObject({
  pageUrl: z.string().min(1).max(2000),
  retrieved: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  text: z.string().min(1),
});
export type OwnWordsInput = {
  readonly pageUrl: string;
  readonly retrieved: string;
  readonly text: string;
};

/** Picks the three fields by name and parses them; nothing else of the source is copied. */
export function toOwnWordsInput(source: Readonly<Record<string, unknown>>): OwnWordsInput {
  return OwnWordsInputSchema.parse({
    pageUrl: source.pageUrl,
    retrieved: source.retrieved,
    text: source.text,
  });
}

/** `W` + the first 40 hex characters of the page text's SHA-256 (PC12B-53). */
export function ownWordsCustomId(textSha256: string): string {
  return `W${textSha256.slice(0, 40)}`;
}

/** The user message: the page in its marked block, the text placed unchanged for grounding. */
export function ownWordsUserText(input: OwnWordsInput): string {
  return (
    `<page url="${escapeAttribute(input.pageUrl)}" retrieved="${escapeAttribute(input.retrieved)}">` +
    `${input.text}</page>`
  );
}

/** The output schema: strict objects, the issue an enum of the ids given, no length keyword. */
export function ownWordsJsonSchema(issueIds: readonly string[]): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['quotes'],
    properties: {
      quotes: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['issue', 'quote'],
          properties: {
            issue: { enum: [...issueIds] },
            quote: { type: 'string' },
          },
        },
      },
    },
  };
}

/** The zod schema the answer is validated with. */
export function ownWordsOutputSchema(
  issueIds: readonly string[],
): z.ZodType<{ quotes: { issue: string; quote: string }[] }> {
  const allowed = new Set(issueIds);
  return z.strictObject({
    quotes: z.array(
      z.strictObject({
        issue: z.string().refine((issue) => allowed.has(issue), 'not an issue of the list'),
        quote: z.string(),
      }),
    ),
  });
}

/**
 * The request: the fixed block cached (08's setting), effort low with adaptive thinking, 2,500
 * tokens, structured output. Refused above the 60,000-token guard before it exists (D-282).
 */
export function buildOwnWordsRequest(
  input: OwnWordsInput,
  issues: readonly IssueLine[],
): AiRequest {
  const page = toOwnWordsInput(input);
  const system = ownWordsFixedBlock(issues);
  const userText = ownWordsUserText(page);
  const estimatedPromptTokens = estimateTokens(system.length + userText.length);
  assertWithinLimit(estimatedPromptTokens);
  return {
    system,
    content: [{ type: 'text', text: userText }],
    maxTokens: EXTRACTION_MAX_TOKENS,
    outputSchema: ownWordsJsonSchema(issues.map((issue) => issue.id)),
    estimatedPromptTokens,
    cacheSystem: true,
  };
}

export type OwnWordsParse =
  | { kind: 'ok'; quotes: readonly { issue: string; quote: string }[] }
  | { kind: 'refusal' }
  | { kind: 'truncated' }
  | { kind: 'invalid' };

/** The stop reason first; an end_turn is parsed and validated, another stop is invalid. */
export function parseOwnWordsResult(
  outcome: AiOutcome,
  issueIds: readonly string[],
): OwnWordsParse {
  switch (outcome.kind) {
    case 'refusal':
      return { kind: 'refusal' };
    case 'max_tokens':
      return { kind: 'truncated' };
    case 'other_stop':
      return { kind: 'invalid' };
    case 'end_turn': {
      const parsed = parseJsonOutput(outcome, ownWordsOutputSchema(issueIds));
      return parsed.ok ? { kind: 'ok', quotes: parsed.value.quotes } : { kind: 'invalid' };
    }
  }
}
