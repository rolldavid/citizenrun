/**
 * The `minutes_a` and `minutes_b` call kinds (D-942 O-Q): the recorded votes printed in one local
 * body's published minutes, read twice with different prompts. The input has three fields and
 * nothing else (INV-72): the body's name, the meeting date and the minutes text. No roster, party
 * or earlier vote can reach the request; matching a printed name to a person is code. The answer
 * holds names, options and quotes exactly as printed; grounding and agreement happen at assembly.
 */
import { z } from 'zod';
import { parseJsonOutput } from './messages.ts';
import { MINUTES_A_PROMPT_VERSION, minutesAFixedBlock } from './prompts/minutes-a-v1.ts';
import { MINUTES_B_PROMPT_VERSION, minutesBFixedBlock } from './prompts/minutes-b-v1.ts';
import { assertWithinLimit, estimateTokens } from './tokens.ts';
import type { AiBatchItem } from './client.ts';
import type { AiOutcome } from './types.ts';

export { MINUTES_A_PROMPT_VERSION, MINUTES_A_RULES_V1 } from './prompts/minutes-a-v1.ts';
export { MINUTES_B_PROMPT_VERSION, MINUTES_B_RULES_V1 } from './prompts/minutes-b-v1.ts';
export { MINUTES_COMMON_RULES } from './prompts/minutes-common.ts';

/** Pass A reads item by item; pass B member by member. */
export const MINUTES_PASSES = ['A', 'B'] as const;
export type MinutesPass = (typeof MINUTES_PASSES)[number];

/** The prompt version of each pass, recorded on its manifest and findings. */
export const MINUTES_PROMPT_VERSIONS = {
  A: MINUTES_A_PROMPT_VERSION,
  B: MINUTES_B_PROMPT_VERSION,
} as const;

/** The first max_tokens of either pass. */
export const MINUTES_MAX_TOKENS = 3000; // D-942 O-Q
/** The one retry after a max_tokens stop; a second stop is `truncated`. */
export const MINUTES_RETRY_MAX_TOKENS = 6000; // D-942 O-Q

/** The options a member's recorded vote reads as. */
export const MINUTES_OPTIONS = [
  'yes',
  'no',
  'abstain',
  'present',
  'absent',
  'excused',
  'not_voting',
] as const;
export type MinutesOption = (typeof MINUTES_OPTIONS)[number];

export const MINUTES_OUTCOMES = ['passed', 'failed', 'unclear'] as const;
export type MinutesOutcome = (typeof MINUTES_OUTCOMES)[number];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The body's name, the meeting date when known, and the minutes text; nothing else. */
export type MinutesInput = {
  readonly bodyName: string;
  readonly meetingDate: string | null;
  readonly text: string;
};

/** The only fields a minutes request carries. */
export const MinutesInputSchema = z.strictObject({
  bodyName: z.string().min(1).max(300),
  meetingDate: z.string().regex(ISO_DATE).nullable(),
  text: z.string().min(1),
});

/** Picks the three fields by name and parses them; nothing else of the source is copied. */
export function toMinutesInput(source: Readonly<Record<string, unknown>>): MinutesInput {
  return MinutesInputSchema.parse({
    bodyName: source.bodyName,
    meetingDate: source.meetingDate ?? null,
    text: source.text,
  });
}

const CUSTOM_ID = /^M[0-9a-f]{40}[AB]$/;

/** `M` + the first 40 hex characters of the minutes text's SHA-256 + `A` or `B`. */
export function minutesCustomId(textSha256: string, pass: MinutesPass): string {
  if (!/^[0-9a-f]{40,64}$/.test(textSha256)) {
    throw new RangeError('A minutes custom id takes the hex SHA-256 of the text');
  }
  return `M${textSha256.slice(0, 40)}${pass}`;
}

/** The fixed block of a pass. */
export function minutesFixedBlock(pass: MinutesPass): string {
  return pass === 'A' ? minutesAFixedBlock() : minutesBFixedBlock();
}

function attribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * The user message: the body's name and the meeting date as attributes, the minutes text unescaped
 * inside the marked block, so every quote grounds in the text exactly as stored.
 */
export function minutesUserText(input: MinutesInput): string {
  const date = input.meetingDate ?? 'not given';
  return `<minutes body="${attribute(input.bodyName)}" meeting_date="${date}">\n${input.text}\n</minutes>`;
}

const NULLABLE_STRING = { type: ['string', 'null'] } as const;

/** The output schema sent to both passes: strict objects, every property required. */
export function minutesJsonSchema(): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['meeting_date', 'meeting_date_quote', 'attendance', 'items'],
    properties: {
      meeting_date: NULLABLE_STRING,
      meeting_date_quote: NULLABLE_STRING,
      attendance: {
        anyOf: [
          {
            type: 'object',
            additionalProperties: false,
            required: ['present', 'absent', 'quote'],
            properties: {
              present: { type: 'array', items: { type: 'string' } },
              absent: { type: 'array', items: { type: 'string' } },
              quote: { type: 'string' },
            },
          },
          { type: 'null' },
        ],
      },
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'ordinal',
            'item_label',
            'title_quote',
            'motion_quote',
            'outcome',
            'outcome_quote',
            'unanimous',
            'votes',
            'votes_quote',
          ],
          properties: {
            ordinal: { type: 'integer' },
            item_label: NULLABLE_STRING,
            title_quote: { type: 'string' },
            motion_quote: { type: 'string' },
            outcome: { type: 'string', enum: [...MINUTES_OUTCOMES] },
            outcome_quote: { type: 'string' },
            unanimous: { type: 'boolean' },
            votes: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['name', 'option'],
                properties: {
                  name: { type: 'string' },
                  option: { type: 'string', enum: [...MINUTES_OPTIONS] },
                },
              },
            },
            votes_quote: NULLABLE_STRING,
          },
        },
      },
    },
  };
}

export const MinutesVoteSchema = z.strictObject({
  name: z.string().min(1),
  option: z.enum(MINUTES_OPTIONS),
});

export const MinutesAttendanceSchema = z.strictObject({
  present: z.array(z.string().min(1)),
  absent: z.array(z.string().min(1)),
  quote: z.string(),
});

export const MinutesItemSchema = z.strictObject({
  ordinal: z.int().min(1),
  item_label: z.string().nullable(),
  title_quote: z.string(),
  motion_quote: z.string(),
  outcome: z.enum(MINUTES_OUTCOMES),
  outcome_quote: z.string(),
  unanimous: z.boolean(),
  votes: z.array(MinutesVoteSchema),
  votes_quote: z.string().nullable(),
});

/** The zod schema both passes' answers are validated with; it refuses any extra property. */
export const MinutesOutputSchema = z.strictObject({
  // The date as the model gives it; the assembly checks its form and grounding.
  meeting_date: z.string().nullable(),
  meeting_date_quote: z.string().nullable(),
  attendance: MinutesAttendanceSchema.nullable(),
  items: z.array(MinutesItemSchema),
});
export type MinutesOutput = z.infer<typeof MinutesOutputSchema>;
export type MinutesItem = z.infer<typeof MinutesItemSchema>;

/**
 * The request of one pass: thinking disabled with effort low, 3,000 tokens or 6,000 for the retry,
 * structured output, no cache on any block. Refused above the 60,000-token guard before it exists
 * (D-282).
 */
export function buildMinutesRequest(
  customId: string,
  input: MinutesInput,
  options: { readonly attempt: 1 | 2 },
): AiBatchItem {
  if (!CUSTOM_ID.test(customId)) {
    throw new RangeError('A minutes custom id is M, 40 hex characters and A or B');
  }
  const pass: MinutesPass = customId.endsWith('A') ? 'A' : 'B';
  const minutes = toMinutesInput(input);
  const system = minutesFixedBlock(pass);
  const userText = minutesUserText(minutes);
  const estimatedPromptTokens = estimateTokens(system.length + userText.length);
  assertWithinLimit(estimatedPromptTokens);
  return {
    customId,
    request: {
      system,
      content: [{ type: 'text', text: userText }],
      maxTokens: options.attempt === 2 ? MINUTES_RETRY_MAX_TOKENS : MINUTES_MAX_TOKENS,
      outputSchema: minutesJsonSchema(),
      estimatedPromptTokens,
      thinking: 'disabled',
      cacheSystem: false,
    },
  };
}

export type MinutesParse =
  | { readonly kind: 'ok'; readonly output: MinutesOutput }
  | { readonly kind: 'refusal' }
  | { readonly kind: 'max_tokens' }
  | { readonly kind: 'invalid' };

/** The stop reason first; an end_turn is parsed and validated; another stop is invalid. */
export function parseMinutesResult(result: AiOutcome): MinutesParse {
  switch (result.kind) {
    case 'refusal':
      return { kind: 'refusal' };
    case 'max_tokens':
      return { kind: 'max_tokens' };
    case 'other_stop':
      return { kind: 'invalid' };
    case 'end_turn': {
      const parsed = parseJsonOutput(result, MinutesOutputSchema);
      return parsed.ok ? { kind: 'ok', output: parsed.value } : { kind: 'invalid' };
    }
  }
}
