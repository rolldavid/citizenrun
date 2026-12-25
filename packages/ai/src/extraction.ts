/**
 * The extraction requests: pass A with structured output, pass B with citations (D-282, D-285,
 * D-286 rule 6; PIPE-second-pass). Page text is placed unchanged inside a marked block: it is the
 * exact string grounding reads.
 */
import { z } from 'zod';
import { EXTRACTION_MAX_TOKENS, NATIVE_PDF_TOKENS_PER_PAGE } from './config.ts';
import { parseJsonOutput } from './messages.ts';
import { EXTRACT_PROMPT_VERSION, EXTRACT_V1_INSTRUCTIONS } from './prompts/extract-v1.ts';
import { EXTRACT_V2_INSTRUCTIONS, EXTRACT_V2_PROMPT_VERSION } from './prompts/extract-v2.ts';
import { EXTRACT_V3_INSTRUCTIONS, EXTRACT_V3_PROMPT_VERSION } from './prompts/extract-v3.ts';
import { EXTRACT_V4_INSTRUCTIONS, EXTRACT_V4_PROMPT_VERSION } from './prompts/extract-v4.ts';
import {
  SECOND_PASS_V2_INSTRUCTIONS,
  SECOND_PASS_V2_PROMPT_VERSION,
} from './prompts/second-pass-v2.ts';
import { assertWithinLimit, estimateTokens } from './tokens.ts';
import type { AiContentBlock, AiOutcome, AiRequest } from './types.ts';

export { EXTRACT_V2_INSTRUCTIONS, EXTRACT_V2_PROMPT_VERSION } from './prompts/extract-v2.ts';
export { EXTRACT_V3_INSTRUCTIONS, EXTRACT_V3_PROMPT_VERSION } from './prompts/extract-v3.ts';

export const EXTRACTION_FIELDS = [
  'pay_amount',
  'pay_period',
  'pay_annual',
  'benefits',
  'hours_per_week',
  'full_time',
  'meeting_times',
  'seats',
  'body_size',
  'term_years',
  'election_date',
  'filing_opens',
  'filing_closes',
  'filing_closes_time',
  'filing_fee',
  'signatures',
  'where_to_file',
  'pay_change_note',
  'holder_name',
  'vacant_seats',
  'holder_seat',
  'holder_term_end',
  'candidate_name',
] as const;
export type ExtractionField = (typeof EXTRACTION_FIELDS)[number];

/**
 * The fields a finding can drive a deadline, pay, filing, vacancy or candidate fact with: each is
 * starred, so pass B re-reads it (7.2).
 */
export const ACT_ON_FIELDS: ReadonlySet<ExtractionField> = new Set<ExtractionField>([
  'pay_amount',
  'pay_period',
  'pay_annual',
  'election_date',
  'filing_opens',
  'filing_closes',
  'filing_closes_time',
  'filing_fee',
  'signatures',
  'where_to_file',
  'vacant_seats',
  'candidate_name',
]);

/** A current holder's seat and term end: one value per holder, each tied to the holder its quote names. */
export const HOLDER_DETAIL_FIELDS: ReadonlySet<ExtractionField> = new Set<ExtractionField>([
  'holder_seat',
  'holder_term_end',
]);

/** The fields pass B re-reads (7.2's starred fields): the act-on fields and a holder's seat and term end. */
export const SECOND_PASS_FIELDS: ReadonlySet<ExtractionField> = new Set<ExtractionField>([
  ...ACT_ON_FIELDS,
  ...HOLDER_DETAIL_FIELDS,
]);

/** The only fields a contest ref takes. */
export const CONTEST_FIELDS: ReadonlySet<ExtractionField> = new Set<ExtractionField>([
  'election_date',
  'filing_opens',
  'filing_closes',
  'filing_closes_time',
]);

/** The value format the prompt asks for, per field. */
export const FIELD_FORMATS: Readonly<Record<ExtractionField, string>> = {
  pay_amount: 'dollars, digits with optional cents (52941.00)',
  pay_period: 'year, month or meeting',
  pay_annual: 'dollars',
  benefits: 'comma list of health, retirement, other, or none',
  hours_per_week: 'number',
  full_time: 'yes or no',
  meeting_times: 'comma list of daytime, evenings, weekends',
  seats: 'integer',
  body_size: 'integer',
  term_years: 'number',
  election_date: 'YYYY-MM-DD',
  filing_opens: 'YYYY-MM-DD',
  filing_closes: 'YYYY-MM-DD',
  filing_closes_time: 'HH:MM, 24-hour',
  filing_fee: 'dollars',
  signatures: 'integer',
  where_to_file: 'the office or place named, at most 300 characters',
  pay_change_note: 'the sentence about the next raise or pay vote, at most 300 characters',
  holder_name: "a current officeholder's full name",
  vacant_seats: 'integer: seats the page says are vacant now',
  holder_seat:
    'the seat, district or position label the page gives one current holder, at most 60 characters; the quote names the holder',
  holder_term_end:
    "YYYY-MM-DD, or YYYY-MM when the page gives no day: the end of one current holder's term as written; the quote names the holder and the year",
  candidate_name: "a candidate's full name as the text writes it, one finding per candidate",
};

/** The kinds of page the crawl keeps (PIPE-page-selection). */
export type ExtractionPageKind = 'site' | 'notice' | 'calendar' | 'roster';

/** The instruction blocks of pass A (PIPE-ai-runner prompt versions), oldest first. */
export const EXTRACT_PROMPT_VERSIONS = [
  EXTRACT_PROMPT_VERSION,
  EXTRACT_V2_PROMPT_VERSION,
  EXTRACT_V3_PROMPT_VERSION,
  EXTRACT_V4_PROMPT_VERSION,
] as const;
export type ExtractPromptVersion = (typeof EXTRACT_PROMPT_VERSIONS)[number];

/** The fields `extract-v2` added: `vacant_seats`, on notice and roster pages. */
export const EXTRACT_V2_FIELDS: ReadonlySet<ExtractionField> = new Set<ExtractionField>([
  'vacant_seats',
]);

/** The fields `extract-v3` added: a current holder's seat and term end, on notice and roster pages. */
export const EXTRACT_V3_FIELDS: ReadonlySet<ExtractionField> = HOLDER_DETAIL_FIELDS;

/** The field `extract-v4` added: a candidate's name, on notice pages. */
export const EXTRACT_V4_FIELDS: ReadonlySet<ExtractionField> = new Set<ExtractionField>([
  'candidate_name',
]);

/** The fields each version does not ask: those a later version added. */
const NOT_ASKED: Readonly<Record<ExtractPromptVersion, ReadonlySet<ExtractionField>>> = {
  [EXTRACT_PROMPT_VERSION]: new Set([
    ...EXTRACT_V2_FIELDS,
    ...EXTRACT_V3_FIELDS,
    ...EXTRACT_V4_FIELDS,
  ]),
  [EXTRACT_V2_PROMPT_VERSION]: new Set([...EXTRACT_V3_FIELDS, ...EXTRACT_V4_FIELDS]),
  [EXTRACT_V3_PROMPT_VERSION]: EXTRACT_V4_FIELDS,
  [EXTRACT_V4_PROMPT_VERSION]: new Set(),
};

const INSTRUCTIONS: Readonly<Record<ExtractPromptVersion, string>> = {
  [EXTRACT_PROMPT_VERSION]: EXTRACT_V1_INSTRUCTIONS,
  [EXTRACT_V2_PROMPT_VERSION]: EXTRACT_V2_INSTRUCTIONS,
  [EXTRACT_V3_PROMPT_VERSION]: EXTRACT_V3_INSTRUCTIONS,
  [EXTRACT_V4_PROMPT_VERSION]: EXTRACT_V4_INSTRUCTIONS,
};

/**
 * The newest prompt versions (PIPE-ai-runner's batch manifest): pass A's on a notice page, and
 * pass B's, which every pass B request carries. Pass A's version of a page follows its kind
 * (`extractPromptVersionFor`).
 */
export const PROMPT_VERSIONS = {
  A: EXTRACT_V4_PROMPT_VERSION,
  B: SECOND_PASS_V2_PROMPT_VERSION,
} as const;

/**
 * Notice pages are asked with `extract-v4` (it adds the candidate's name), roster pages with
 * `extract-v3` (a roster names holders, not candidates), every other kind with `extract-v1`.
 */
export function extractPromptVersionFor(kind: ExtractionPageKind): ExtractPromptVersion {
  if (kind === 'notice') return EXTRACT_V4_PROMPT_VERSION;
  if (kind === 'roster') return EXTRACT_V3_PROMPT_VERSION;
  return EXTRACT_PROMPT_VERSION;
}

/** The fixed instruction block of a pass A prompt version. */
export function extractInstructions(version: ExtractPromptVersion): string {
  return INSTRUCTIONS[version];
}

export type ExtractionRef = {
  readonly ref: string;
  readonly kind: 'office' | 'contest';
  readonly label: string;
};
export type ExtractionPage = {
  readonly url: string;
  readonly state: string;
  /** YYYY-MM-DD */
  readonly retrievedOn: string;
  readonly content:
    | { readonly kind: 'text'; readonly text: string }
    | { readonly kind: 'pdf'; readonly base64: string; readonly pages: number };
  readonly refs: readonly ExtractionRef[];
  readonly fields: readonly ExtractionField[];
  /** Pass A's instruction block; absent means `extract-v1`, which never asks the later fields. */
  readonly promptVersion?: ExtractPromptVersion;
};

/** The page's prompt version, `extract-v1` when it names none. */
export function promptVersionOf(page: ExtractionPage): ExtractPromptVersion {
  return page.promptVersion ?? EXTRACT_PROMPT_VERSION;
}

/** The fields pass A asks of a page: its fields, less those a later version than the page's added. */
export function askedFields(page: ExtractionPage): readonly ExtractionField[] {
  const notAsked = NOT_ASKED[promptVersionOf(page)];
  return notAsked.size === 0 ? page.fields : page.fields.filter((field) => !notAsked.has(field));
}

export type Finding = { field: string; value: string; quote: string };

/** `<ref>.<field>` keys a request allows: every field for an office ref, the date fields for a contest ref. */
export function allowedFieldKeys(
  refs: readonly ExtractionRef[],
  fields: readonly ExtractionField[],
): readonly string[] {
  const asked = new Set(fields);
  const keys: string[] = [];
  for (const ref of refs) {
    for (const field of EXTRACTION_FIELDS) {
      if (!asked.has(field)) continue;
      if (ref.kind === 'contest' && !CONTEST_FIELDS.has(field)) continue;
      keys.push(`${ref.ref}.${field}`);
    }
  }
  return keys;
}

/** The findings schema with the field enum of one request (D-285): every property required. */
export function findingsJsonSchema(allowed: readonly string[]): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['findings'],
    properties: {
      findings: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['field', 'value', 'quote'],
          properties: {
            field: { type: 'string', enum: [...allowed] },
            value: { type: 'string' },
            quote: { type: 'string' },
          },
        },
      },
    },
  };
}

export const FindingsResponseSchema: z.ZodType<{ findings: Finding[] }> = z.strictObject({
  findings: z.array(z.strictObject({ field: z.string(), value: z.string(), quote: z.string() })),
});

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function fieldOfKey(key: string): ExtractionField | null {
  const field = key.slice(key.indexOf('.') + 1);
  return (EXTRACTION_FIELDS as readonly string[]).includes(field)
    ? (field as ExtractionField)
    : null;
}

/** The offices and contests sections, each present only when the page has such a ref. */
function refSections(refs: readonly ExtractionRef[]): string[] {
  const sections: string[] = [];
  const offices = refs.filter((ref) => ref.kind === 'office');
  const contests = refs.filter((ref) => ref.kind === 'contest');
  if (offices.length > 0) {
    sections.push(
      `<offices>\n${offices.map((r) => `${r.ref}: ${r.label}`).join('\n')}\n</offices>`,
    );
  }
  if (contests.length > 0) {
    sections.push(
      `<contests>\n${contests.map((r) => `${r.ref}: ${r.label}`).join('\n')}\n</contests>`,
    );
  }
  return sections;
}

/** Pass A's user message: the marked page, its refs and the allowed fields with their formats. */
export function extractionUserText(page: ExtractionPage): string {
  const attrs = `url="${escapeAttribute(page.url)}" state="${escapeAttribute(page.state)}" retrieved="${escapeAttribute(page.retrievedOn)}"`;
  let text =
    page.content.kind === 'text'
      ? `<page ${attrs}>\n${page.content.text}\n</page>`
      : `<page ${attrs}>The page is the attached document.</page>`;
  for (const section of refSections(page.refs)) {
    text += `\n${section}`;
  }
  const lines = allowedFieldKeys(page.refs, askedFields(page)).map((key) => {
    const field = fieldOfKey(key);
    return `${key}: ${field === null ? '' : FIELD_FORMATS[field]}`;
  });
  text += `\n<fields>\n${lines.join('\n')}\n</fields>`;
  return text;
}

function pdfTokens(page: ExtractionPage): number {
  return page.content.kind === 'pdf' ? page.content.pages * NATIVE_PDF_TOKENS_PER_PAGE : 0;
}

/** Estimated prompt tokens of pass A (PIPE-text-extract step 6). */
export function estimateExtractionTokens(page: ExtractionPage): number {
  return (
    estimateTokens(
      extractInstructions(promptVersionOf(page)).length + extractionUserText(page).length,
    ) + pdfTokens(page)
  );
}

export type ExtractionRequestOptions = {
  /** Optional model override for escalated pages; absent uses the default model. */
  readonly model?: string;
  /** Optional max output tokens override; absent uses EXTRACTION_MAX_TOKENS. */
  readonly maxTokens?: number;
};

/** Pass A's request; throws PromptTooLargeError above the token limit. */
export function buildExtractionRequest(
  page: ExtractionPage,
  opts?: ExtractionRequestOptions,
): AiRequest {
  const estimatedPromptTokens = estimateExtractionTokens(page);
  assertWithinLimit(estimatedPromptTokens);
  const content: AiContentBlock[] = [];
  if (page.content.kind === 'pdf') {
    content.push({ type: 'document_pdf', base64: page.content.base64, title: page.url });
  }
  content.push({ type: 'text', text: extractionUserText(page) });
  return {
    system: extractInstructions(promptVersionOf(page)),
    content,
    maxTokens: opts?.maxTokens ?? EXTRACTION_MAX_TOKENS,
    outputSchema: findingsJsonSchema(allowedFieldKeys(page.refs, askedFields(page))),
    estimatedPromptTokens,
    ...(opts?.model === undefined ? {} : { model: opts.model }),
  };
}

const SECOND_PASS_ASK =
  'For each line below, write the line with its value from the document, one line per field, and cite the sentence it comes from:';

function secondPassPrompt(refs: readonly ExtractionRef[], lines: readonly string[]): string {
  const asked = lines.map((line) => `${line.endsWith(':') ? line.slice(0, -1) : line}:`);
  return `${refSections(refs).join('\n')}\n${SECOND_PASS_ASK}\n${asked.join('\n')}`;
}

/** Estimated prompt tokens of pass B. */
export function estimateSecondPassTokens(page: ExtractionPage, lines: readonly string[]): number {
  const documentChars = page.content.kind === 'text' ? page.content.text.length : 0;
  return (
    estimateTokens(
      SECOND_PASS_V2_INSTRUCTIONS.length +
        page.url.length +
        documentChars +
        secondPassPrompt(page.refs, lines).length,
    ) + pdfTokens(page)
  );
}

/**
 * Pass B's request: the stored text as a cited document and one line per `<ref>.<field>` key. No
 * output format: citations and structured output cannot be combined.
 */
export function buildSecondPassRequest(
  page: ExtractionPage & { readonly content: { readonly kind: 'text'; readonly text: string } },
  lines: readonly string[],
): AiRequest {
  const estimatedPromptTokens = estimateSecondPassTokens(page, lines);
  assertWithinLimit(estimatedPromptTokens);
  return {
    system: SECOND_PASS_V2_INSTRUCTIONS,
    content: [
      { type: 'document_text', text: page.content.text, title: page.url, citations: true },
      { type: 'text', text: secondPassPrompt(page.refs, lines) },
    ],
    maxTokens: EXTRACTION_MAX_TOKENS,
    outputSchema: null,
    estimatedPromptTokens,
  };
}

export type ExtractionParse =
  | {
      readonly kind: 'findings';
      readonly findings: readonly {
        readonly field: string;
        readonly value: string;
        readonly quote: string;
      }[];
      readonly unknownFields: number;
    }
  | { readonly kind: 'refusal' }
  | { readonly kind: 'truncated' }
  | { readonly kind: 'invalid' };

function allowedByLowerCase(allowed: readonly string[]): ReadonlyMap<string, string> {
  return new Map(allowed.map((key) => [key.toLowerCase(), key]));
}

/** Pass A's outcome as findings with the allowed spelling of each field (D-285). */
export function parseExtraction(outcome: AiOutcome, allowed: readonly string[]): ExtractionParse {
  if (outcome.kind === 'refusal') return { kind: 'refusal' };
  if (outcome.kind === 'max_tokens') return { kind: 'truncated' };
  if (outcome.kind === 'other_stop') return { kind: 'invalid' };
  const parsed = parseJsonOutput(outcome, FindingsResponseSchema);
  if (!parsed.ok) return { kind: 'invalid' };
  const byLower = allowedByLowerCase(allowed);
  const findings: { field: string; value: string; quote: string }[] = [];
  let unknownFields = 0;
  for (const finding of parsed.value.findings) {
    const field = byLower.get(finding.field.toLowerCase());
    if (field === undefined) {
      unknownFields += 1;
      continue;
    }
    findings.push({ field, value: finding.value, quote: finding.quote });
  }
  return { kind: 'findings', findings, unknownFields };
}

export type SecondPassParse =
  | {
      readonly kind: 'lines';
      readonly lines: readonly {
        readonly ref: string;
        readonly field: ExtractionField;
        readonly value: string;
        readonly citedTexts: readonly string[];
      }[];
    }
  | { readonly kind: 'refusal' }
  | { readonly kind: 'truncated' }
  | { readonly kind: 'invalid' };

const SECOND_PASS_LINE = /^\s*([oc]\d{1,3})\.([a-z_]+):\s*(.*)$/i;

/** Pass B's outcome as one value per asked line, with the cited texts of the blocks it spans. */
export function parseSecondPass(outcome: AiOutcome, allowed: readonly string[]): SecondPassParse {
  if (outcome.kind === 'refusal') return { kind: 'refusal' };
  if (outcome.kind === 'max_tokens') return { kind: 'truncated' };
  if (outcome.kind === 'other_stop') return { kind: 'invalid' };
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
  const byLower = allowedByLowerCase(allowed);
  const lines: {
    ref: string;
    field: ExtractionField;
    value: string;
    citedTexts: readonly string[];
  }[] = [];
  let lineStart = 0;
  for (const line of text.split('\n')) {
    const lineEnd = lineStart + line.length;
    const match = SECOND_PASS_LINE.exec(line);
    const key = match
      ? byLower.get(`${match[1] ?? ''}.${match[2] ?? ''}`.toLowerCase())
      : undefined;
    const value = (match?.[3] ?? '').trim();
    const field = key === undefined ? null : fieldOfKey(key);
    if (key !== undefined && field !== null && value !== '') {
      const citedTexts: string[] = [];
      for (const range of ranges) {
        if (range.start < lineEnd && lineStart < range.end) {
          for (const cited of range.citedTexts) {
            if (!citedTexts.includes(cited)) citedTexts.push(cited);
          }
        }
      }
      lines.push({ ref: key.slice(0, key.indexOf('.')), field, value, citedTexts });
    }
    lineStart = lineEnd + 1;
  }
  return { kind: 'lines', lines };
}
