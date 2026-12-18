/**
 * The label call kinds of PIPE-ai-label: pass A (`label_a`), pass B (`label_b`) and the issue
 * screen (`issue_screen`); `own_words` is in own-words.ts. A request is built only from the typed inputs below, which hold a
 * measure's or an executive document's own words and nothing about a person (INV-72).
 */
import { z } from 'zod';
import { labelBUnits } from './label-b-lines.ts';
import type { LabelBRejection } from './label-b-lines.ts';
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

/** The executive documents the two label passes read: an executive order's own text. */
export const LABEL_DOCUMENT_KINDS = ['executive_order'] as const;
/** An executive document's text basis: its whole text, or the text cut under the token limit. */
export const DOCUMENT_TEXT_BASES = ['text', 'capped'] as const;

/**
 * The only fields an executive document's label request carries: never the signer as a person
 * record, the office, a vote, party, tally or sponsor (INV-72). Names inside the document's own
 * text stay as written.
 */
export const LabelDocumentInputSchema = z.strictObject({
  kind: z.literal('executive_order'),
  identifier: z.string().min(1).max(60),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  basis: z.enum(DOCUMENT_TEXT_BASES),
  title: z.string().min(1).max(2000),
  text: z.string().min(1),
});
export type LabelDocumentInput = z.infer<typeof LabelDocumentInputSchema>;

/** What the two label passes read: one measure version, or one executive document. */
export type LabelInput = LabelMeasureInput | LabelDocumentInput;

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

/** Picks the document's six fields by name and parses them; nothing else of the source is copied. */
export function toLabelDocumentInput(
  source: Readonly<Record<string, unknown>>,
): LabelDocumentInput {
  return LabelDocumentInputSchema.parse({
    kind: source.kind,
    identifier: source.identifier,
    date: source.date,
    basis: source.basis,
    title: source.title,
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

/** A value placed inside a double-quoted attribute of a marked block. */
export function escapeAttribute(value: string): string {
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

/** Pass A's user text for an executive document; the title and text are placed unchanged. */
export function labelADocumentUserText(d: LabelDocumentInput): string {
  const open =
    `<document kind="${escapeAttribute(d.kind)}" identifier="${escapeAttribute(d.identifier)}"` +
    ` date="${escapeAttribute(d.date)}" basis="${escapeAttribute(d.basis)}">`;
  return `${open}\n<title>${d.title}</title>\n<text>\n${d.text}\n</text>\n</document>`;
}

function isDocument(input: LabelInput): input is LabelDocumentInput {
  return 'kind' in input;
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

/**
 * Pass A: the fixed block, the measure or the executive document in its marked block, structured
 * output, adaptive thinking. The fixed block is the same for both.
 */
export function buildLabelARequest(
  m: LabelInput,
  fixedBlock: string,
  v: LabelVocabulary,
  o: { readonly maxTokens: 2500 | 4000; readonly cache: boolean },
): AiRequest {
  const userText = isDocument(m) ? labelADocumentUserText(m) : labelAUserText(m);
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

/**
 * Pass B: the same fixed block, the text as a citable document titled with the identifier, then
 * the line instruction; a measure and an executive document alike.
 */
export function buildLabelBRequest(
  m: LabelInput,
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
      /** Number of labels returned before checking the vocabulary. */
      rawLabelCount: number;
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
    rawLabelCount: parsed.value.labels.length,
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

export type LabelBParse =
  | {
      kind: 'lines';
      lines: readonly LabelBLine[];
      /** One reason per line in the form of a label whose values were not read. */
      rejected: readonly LabelBRejection[];
    }
  | StopParse;

/**
 * Pass B's label lines (`labelBUnits`), read from one running string of the text blocks. A line
 * takes the cited texts of every block its range overlaps, then those of the prose after it up to
 * the next label line; a line written next to another label line, with no prose between them,
 * takes only its own, because the prose after a group of lines cannot be told apart.
 */
export function parseLabelB(outcome: AiOutcome, v: LabelVocabulary): LabelBParse {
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
  const citedIn = (start: number, end: number, into: string[]): void => {
    for (const range of ranges) {
      if (range.start < end && start < range.end) {
        for (const cited of range.citedTexts) {
          if (!into.includes(cited)) into.push(cited);
        }
      }
    }
  };
  const hasProse = (start: number, end: number): boolean => text.slice(start, end).trim() !== '';
  const units = labelBUnits(text, v);
  const lines: LabelBLine[] = [];
  const rejected: LabelBRejection[] = [];
  for (const [index, unit] of units.entries()) {
    if (typeof unit.read === 'string') {
      rejected.push(unit.read);
      continue;
    }
    const previous = units[index - 1];
    const proseEnd = units[index + 1]?.start ?? text.length;
    const citedTexts: string[] = [];
    citedIn(unit.start, unit.end, citedTexts);
    if (
      (previous === undefined || hasProse(previous.end, unit.start)) &&
      hasProse(unit.end, proseEnd)
    ) {
      citedIn(unit.end, proseEnd, citedTexts);
    }
    lines.push({ ...unit.read, citedTexts });
  }
  return { kind: 'lines', lines, rejected };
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
