/**
 * The `tag_only` call kind (PIPE-ai-label, PIPE-records-legistar): one local matter's title and
 * text, read for the issues its text deals with. The input has two fields and nothing else
 * (INV-72): no vote, party, tally, sponsor or name can reach the request. The answer holds issue
 * ids and quotes only, and a tag never carries a direction.
 */
import { z } from 'zod';
import { parseJsonOutput } from './messages.ts';
import { tagOnlyFixedBlock } from './prompts/tag-only-v1.ts';
import type { ScreenIssueLine } from './prompts/tag-only-v1.ts';
import { assertWithinLimit, estimateTokens } from './tokens.ts';
import type { AiBatchItem } from './client.ts';
import type { AiOutcome } from './types.ts';

export {
  TAG_ONLY_PROMPT_VERSION,
  TAG_ONLY_RULES_V1,
  tagOnlyFixedBlock,
} from './prompts/tag-only-v1.ts';
export type { ScreenIssueLine } from './prompts/tag-only-v1.ts';

/** The tag's max_tokens, the screen's (PC12B-56); a max_tokens stop is never retried. */
export const TAG_ONLY_MAX_TOKENS = 1000; // PC12B-56

/** The matter's title and its text at the action; nothing else. */
export type TagOnlyInput = { readonly title: string; readonly text: string };

/** The only fields a tag request carries. */
export const TagOnlyInputSchema = z.strictObject({
  title: z.string(),
  text: z.string().min(1),
});

/** Picks the two fields by name and parses them; nothing else of the source is copied. */
export function toTagOnlyInput(source: Readonly<Record<string, unknown>>): TagOnlyInput {
  return TagOnlyInputSchema.parse({ title: source.title, text: source.text });
}

const TITLE_BREAK = /[\r\n\t]/g;

/**
 * The one cached text a tag request is built from: the title with every CR, LF and tab turned
 * into a space and trimmed, a line feed, then the text; NFC. Its SHA-256 is the findings key.
 */
export function tagDocument(input: TagOnlyInput): string {
  return `${input.title.replace(TITLE_BREAK, ' ').trim()}\n${input.text}`.normalize('NFC');
}

/** The inverse of tagDocument: everything before the first line feed is the title. */
export function splitTagDocument(doc: string): TagOnlyInput {
  const at = doc.indexOf('\n');
  if (at === -1) return { title: doc, text: '' };
  return { title: doc.slice(0, at), text: doc.slice(at + 1) };
}

/** `T` + the first 40 hex characters of the tag document's SHA-256 (PC12B-53). */
export function tagOnlyCustomId(textSha256: string): string {
  return `T${textSha256.slice(0, 40)}`;
}

/** The user message: the matter in its marked block, title and text unescaped for grounding. */
export function tagOnlyUserText(input: TagOnlyInput): string {
  return `<matter><title>${input.title}</title><text>${input.text}</text></matter>`;
}

/** The output schema sent: strict objects, the issue an enum of the ids given, all required. */
export function tagOnlyJsonSchema(issueIds: readonly string[]): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['tags'],
    properties: {
      tags: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['issue', 'quote'],
          properties: {
            issue: { type: 'string', enum: [...issueIds] },
            quote: { type: 'string' },
          },
        },
      },
    },
  };
}

/** The zod schema the answer is validated with. */
export function tagOnlyOutputSchema(
  issueIds: readonly string[],
): z.ZodType<{ tags: { issue: string; quote: string }[] }> {
  const allowed = new Set(issueIds);
  return z.strictObject({
    tags: z.array(
      z.strictObject({
        issue: z.string().refine((issue) => allowed.has(issue), 'not an issue of the list'),
        quote: z.string(),
      }),
    ),
  });
}

/**
 * The request: thinking disabled with effort low, 1,000 tokens, structured output, no cache on any
 * block (PC12B-56). Refused above the 60,000-token guard before it exists (D-282).
 */
export function buildTagOnlyRequest(
  customId: string,
  input: TagOnlyInput,
  issues: readonly ScreenIssueLine[],
): AiBatchItem {
  if (!/^T[0-9a-f]{40}$/.test(customId)) {
    throw new RangeError('A tag custom id is T and 40 hex characters');
  }
  const matter = toTagOnlyInput(input);
  const system = tagOnlyFixedBlock(issues);
  const userText = tagOnlyUserText(matter);
  const estimatedPromptTokens = estimateTokens(system.length + userText.length);
  assertWithinLimit(estimatedPromptTokens);
  return {
    customId,
    request: {
      system,
      content: [{ type: 'text', text: userText }],
      maxTokens: TAG_ONLY_MAX_TOKENS,
      outputSchema: tagOnlyJsonSchema(issues.map((line) => line.issue)),
      estimatedPromptTokens,
      thinking: 'disabled',
      cacheSystem: false,
    },
  };
}

export type TagOnlyParse =
  | { kind: 'ok'; tags: readonly { issue: string; quote: string }[] }
  | { kind: 'refusal' }
  | { kind: 'max_tokens' }
  | { kind: 'schema_error' };

/** The stop reason first; an end_turn is parsed and validated; another stop is a schema error. */
export function parseTagOnlyResult(result: AiOutcome, issueIds: readonly string[]): TagOnlyParse {
  switch (result.kind) {
    case 'refusal':
      return { kind: 'refusal' };
    case 'max_tokens':
      return { kind: 'max_tokens' };
    case 'other_stop':
      return { kind: 'schema_error' };
    case 'end_turn': {
      const parsed = parseJsonOutput(result, tagOnlyOutputSchema(issueIds));
      return parsed.ok ? { kind: 'ok', tags: parsed.value.tags } : { kind: 'schema_error' };
    }
  }
}
