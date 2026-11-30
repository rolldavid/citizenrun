/**
 * The label call kinds of PIPE-ai-label: pass A (`label_a`), pass B (`label_b`) and the issue
 * screen (`issue_screen`). A request is built only from the typed inputs below, which hold a
 * measure's own words and nothing about a person (INV-72).
 */
import { z } from 'zod';
import { LABEL_B_INSTRUCTION } from './prompts/label-v1.ts';
import { SCREEN_ITEMS_MAX, SCREEN_MAX_TOKENS } from './config.ts';
import { parseJsonOutput } from './messages.ts';
import { assertWithinLimit, estimateTokens } from './tokens.ts';
import type { AiOutcome, AiRequest } from './types.ts';

/** The text bases a label request can carry; the same values as the record package's text basis. */
export const TEXT_BASES_AI = ['whole', 'abstract', 'capped', 'title'] as const;

/** The only fields a label request carries. */
export const LabelMeasureInputSchema = z.strictObject({
  body: z.string().min(1).max(40),
  identifier: z.string().min(1).max(60),
  title: z.string().min(1).max(2000),
  versionCode: z.string().min(1).max(13),
  basis: z.enum(TEXT_BASES_AI),
  text: z.string().min(1),
});
export type LabelMeasureInput = z.infer<typeof LabelMeasureInputSchema>;

/** The only fields an issue screen item carries. */
export const ScreenItemInputSchema = z.strictObject({
  n: z.int().min(1).max(25),
  body: z.string().min(1).max(40),
  identifier: z.string().min(1).max(60),
  title: z.string().min(1).max(2000),
  subjects: z.array(z.string().max(200)).max(50),
  excerpt: z.string().max(1500),
});
export type ScreenItemInput = z.infer<typeof ScreenItemInputSchema>;

/** Picks the six fields by name and parses them; nothing else of the source is copied. */
export function toLabelMeasureInput(source: Readonly<Record<string, unknown>>): LabelMeasureInput {
  return LabelMeasureInputSchema.parse({
    body: source.body,
    identifier: source.identifier,
    title: source.title,
    versionCode: source.versionCode,
    basis: source.basis,
    text: source.text,
  });
}

/** Picks an item's fields by name and parses them, numbered `n`; nothing else is copied. */
export function toScreenItemInput(
  source: Readonly<Record<string, unknown>>,
  n: number,
): ScreenItemInput {
  return ScreenItemInputSchema.parse({
    n,
    body: source.body,
    identifier: source.identifier,
    title: source.title,
    subjects: source.subjects,
    excerpt: source.excerpt,
  });
}

export type LabelVocabulary = {
  readonly issues: readonly string[];
  readonly families: readonly string[];
  readonly countries: readonly string[];
};

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Pass A's user text; the title and text are placed unchanged, because grounding reads the exact text. */
export function labelAUserText(m: LabelMeasureInput): string {
  const open =
    `<measure body="${escapeAttribute(m.body)}" identifier="${escapeAttribute(m.identifier)}"` +
    ` version="${escapeAttribute(m.versionCode)}" basis="${escapeAttribute(m.basis)}">`;
  return `${open}\n<title>${m.title}</title>\n<text>\n${m.text}\n</text>\n</measure>`;
}

/** Pass A's output schema: strict objects, the rubric's enums, no length keyword. */
export function labelAJsonSchema(v: LabelVocabulary): Readonly<Record<string, unknown>> {
  const country =
    v.countries.length === 0
      ? { type: 'null' }
      : { anyOf: [{ enum: [...v.countries] }, { type: 'null' }] };
  return {
    type: 'object',
    additionalProperties: false,
    required: ['labels', 'has_unrelated_provisions', 'binding'],
    properties: {
      labels: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['issue', 'family', 'country', 'yes_means', 'quote'],
          properties: {
            issue: { enum: [...v.issues] },
            family: { enum: [...v.families] },
            country,
            yes_means: { enum: ['advances', 'reverses', 'unclear'] },
            quote: { type: 'string' },
          },
        },
      },
      has_unrelated_provisions: {
        type: 'object',
        additionalProperties: false,
        required: ['value', 'quote'],
        properties: {
          value: { type: 'boolean' },
          quote: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        },
      },
      binding: { type: 'boolean' },
    },
  };
}

/** Pass A: the fixed block, the measure in its marked block, structured output, adaptive thinking. */
export function buildLabelARequest(
  m: LabelMeasureInput,
  fixedBlock: string,
  v: LabelVocabulary,
  o: { readonly maxTokens: 2500 | 4000; readonly cache: boolean },
): AiRequest {
  const userText = labelAUserText(m);
  const estimatedPromptTokens = estimateTokens(fixedBlock.length + userText.length);
  assertWithinLimit(estimatedPromptTokens);
  return {
    system: fixedBlock,
    content: [{ type: 'text', text: userText }],
    maxTokens: o.maxTokens,
    outputSchema: labelAJsonSchema(v),
    estimatedPromptTokens,
    cacheSystem: o.cache,
  };
}

/** Pass B: the same fixed block, the text as a citable document, then the line instruction. */
export function buildLabelBRequest(
  m: LabelMeasureInput,
  fixedBlock: string,
  o: { readonly maxTokens: 2500 | 4000; readonly cache: boolean },
): AiRequest {
  const estimatedPromptTokens = estimateTokens(
    fixedBlock.length + m.identifier.length + m.text.length + LABEL_B_INSTRUCTION.length,
  );
  assertWithinLimit(estimatedPromptTokens);
  return {
    system: fixedBlock,
    content: [
      { type: 'document_text', text: m.text, title: m.identifier, citations: true },
      { type: 'text', text: LABEL_B_INSTRUCTION },
    ],
    maxTokens: o.maxTokens,
    // Citations and structured output cannot be combined.
    outputSchema: null,
    estimatedPromptTokens,
    cacheSystem: o.cache,
  };
}

/** The screen's user text: one marked block per item. */
export function screenUserText(items: readonly ScreenItemInput[]): string {
  return items
    .map(
      (item) =>
        `<item n="${String(item.n)}" body="${escapeAttribute(item.body)}" identifier="${escapeAttribute(item.identifier)}">` +
        `\n<title>${item.title}</title>\n<subjects>${item.subjects.join('; ')}</subjects>\n<excerpt>${item.excerpt}</excerpt>\n</item>`,
    )
    .join('\n');
}

/** The screen's output schema; `itemCount` bounds the parse, never the schema (no length keyword). */
export function issueScreenJsonSchema(
  issueIds: readonly string[],
  itemCount: number,
): Readonly<Record<string, unknown>> {
  if (!Number.isInteger(itemCount) || itemCount < 1 || itemCount > SCREEN_ITEMS_MAX) {
    throw new RangeError('An issue screen holds 1 to 25 items');
  }
  return {
    type: 'object',
    additionalProperties: false,
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['n', 'issues'],
          properties: {
            n: { type: 'integer' },
            issues: { type: 'array', items: { enum: [...issueIds] } },
          },
        },
      },
    },
  };
}

/** The issue screen: thinking off, never cached, at most 25 items (PC12B-56). */
export function buildIssueScreenRequest(
  items: readonly ScreenItemInput[],
  screenBlock: string,
  issueIds: readonly string[],
): AiRequest {
  if (items.length < 1 || items.length > SCREEN_ITEMS_MAX) {
    throw new RangeError('An issue screen holds 1 to 25 items');
  }
  const userText = screenUserText(items);
  const estimatedPromptTokens = estimateTokens(screenBlock.length + userText.length);
  assertWithinLimit(estimatedPromptTokens);
  return {
    system: screenBlock,
    content: [{ type: 'text', text: userText }],
    maxTokens: SCREEN_MAX_TOKENS,
    outputSchema: issueScreenJsonSchema(issueIds, items.length),
    estimatedPromptTokens,
    thinking: 'disabled',
    cacheSystem: false,
  };
}

type StopParse = { kind: 'refusal' } | { kind: 'truncated' } | { kind: 'invalid' };

/** The stop reason read before any content; null for an end_turn. */
function stopParse(outcome: AiOutcome): StopParse | null {
  switch (outcome.kind) {
    case 'refusal':
      return { kind: 'refusal' };
    case 'max_tokens':
      return { kind: 'truncated' };
    case 'other_stop':
      return { kind: 'invalid' };
    case 'end_turn':
      return null;
  }
}

const YesMeans = z.enum(['advances', 'reverses', 'unclear']);

const LabelAOutputSchema = z.strictObject({
  labels: z.array(
    z.strictObject({
      issue: z.string(),
      family: z.string(),
      country: z.string().nullable(),
      yes_means: YesMeans,
      quote: z.string(),
    }),
  ),
  has_unrelated_provisions: z.strictObject({ value: z.boolean(), quote: z.string().nullable() }),
  binding: z.boolean(),
});

export type LabelAParse =
  | {
      kind: 'labels';
      labels: readonly {
        issue: string;
        family: string;
        country: string | null;
        yesMeans: 'advances' | 'reverses' | 'unclear';
        quote: string;
      }[];
      unrelated: { value: boolean; quote: string | null };
      binding: boolean;
    }
  | StopParse;

/** The issue a family id belongs to: the part before its first dot. */
function issueOfFamily(family: string): string {
  const dot = family.indexOf('.');
  return dot === -1 ? family : family.slice(0, dot);
}

/** Pass A's answer; a label outside the vocabulary is dropped, never the whole answer. */
export function parseLabelA(outcome: AiOutcome, v: LabelVocabulary): LabelAParse {
  const stopped = stopParse(outcome);
  if (stopped !== null) return stopped;
  const parsed = parseJsonOutput(outcome, LabelAOutputSchema);
  if (!parsed.ok) return { kind: 'invalid' };
  const issues = new Set(v.issues);
  const families = new Set(v.families);
  const countries = new Set(v.countries);
  const labels = parsed.value.labels
    .filter(
      (label) =>
        issues.has(label.issue) &&
        families.has(label.family) &&
        issueOfFamily(label.family) === label.issue &&
        (label.country === null || countries.has(label.country)),
    )
    .map((label) => ({
      issue: label.issue,
      family: label.family,
      country: label.country,
      yesMeans: label.yes_means,
      quote: label.quote,
    }));
  return {
    kind: 'labels',
    labels,
    unrelated: {
      value: parsed.value.has_unrelated_provisions.value,
      quote: parsed.value.has_unrelated_provisions.quote,
    },
    binding: parsed.value.binding,
  };
}

export type LabelBLine = {
  issue: string;
  family: string;
  country: string | null;
  direction: 'advances' | 'reverses' | 'none';
  clean: 'clean' | 'mixed';
  citedTexts: readonly string[];
};

const LABEL_B_LINE =
  /^\s*([a-z0-9-]+)\s*,\s*([a-z0-9.-]+)\s*,\s*([A-Za-z]{2}|none)\s*,\s*(advances|reverses|none)\s*,\s*(clean|mixed)\s*\.?\s*$/i;

/**
 * Pass B's plain lines: one running string of the text blocks, each line matched case-insensitively
 * and given the cited texts of every block its range overlaps; other lines are ignored.
 */
export function parseLabelB(
  outcome: AiOutcome,
  v: LabelVocabulary,
): { kind: 'lines'; lines: readonly LabelBLine[] } | StopParse {
  const stopped = stopParse(outcome);
  if (stopped !== null) return stopped;
  if (outcome.kind !== 'end_turn') return { kind: 'invalid' };
  const ranges: { start: number; end: number; citedTexts: readonly string[] }[] = [];
  let text = '';
  for (const block of outcome.blocks) {
    ranges.push({
      start: text.length,
      end: text.length + block.text.length,
      citedTexts: block.citedTexts,
    });
    text += block.text;
  }
  const issues = new Map(v.issues.map((issue) => [issue.toLowerCase(), issue]));
  const families = new Map(v.families.map((family) => [family.toLowerCase(), family]));
  const lines: LabelBLine[] = [];
  let lineStart = 0;
  for (const line of text.split('\n')) {
    const lineEnd = lineStart + line.length;
    const match = LABEL_B_LINE.exec(line);
    const issue = match ? issues.get((match[1] ?? '').toLowerCase()) : undefined;
    const family = match ? families.get((match[2] ?? '').toLowerCase()) : undefined;
    if (match && issue !== undefined && family !== undefined) {
      const country =
        (match[3] ?? '').toLowerCase() === 'none' ? null : (match[3] ?? '').toUpperCase();
      const citedTexts: string[] = [];
      for (const range of ranges) {
        if (range.start < lineEnd && lineStart < range.end) {
          for (const cited of range.citedTexts) {
            if (!citedTexts.includes(cited)) citedTexts.push(cited);
          }
        }
      }
      lines.push({
        issue,
        family,
        country,
        direction: (match[4] ?? '').toLowerCase() as LabelBLine['direction'],
        clean: (match[5] ?? '').toLowerCase() as LabelBLine['clean'],
        citedTexts,
      });
    }
    lineStart = lineEnd + 1;
  }
  return { kind: 'lines', lines };
}

const ScreenOutputSchema = z.strictObject({
  items: z.array(z.strictObject({ n: z.int(), issues: z.array(z.string()) })),
});

/** The screen's answer: each n from 1 to itemCount once, issue ids filtered to the list. */
export function parseIssueScreen(
  outcome: AiOutcome,
  issueIds: readonly string[],
  itemCount: number,
): { kind: 'items'; items: readonly { n: number; issues: readonly string[] }[] } | StopParse {
  const stopped = stopParse(outcome);
  if (stopped !== null) return stopped;
  const parsed = parseJsonOutput(outcome, ScreenOutputSchema);
  if (!parsed.ok) return { kind: 'invalid' };
  const allowed = new Set(issueIds);
  const seen = new Set<number>();
  const items: { n: number; issues: readonly string[] }[] = [];
  for (const item of parsed.value.items) {
    if (item.n < 1 || item.n > itemCount || seen.has(item.n)) continue;
    seen.add(item.n);
    items.push({
      n: item.n,
      issues: [...new Set(item.issues.filter((issue) => allowed.has(issue)))],
    });
  }
  return { kind: 'items', items };
}
