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
import { SECOND_PASS_V1_INSTRUCTIONS } from './prompts/second-pass-v1.ts';
import { assertWithinLimit, estimateTokens } from './tokens.ts';
import type { AiContentBlock, AiOutcome, AiRequest } from './types.ts';

export { EXTRACT_V2_INSTRUCTIONS, EXTRACT_V2_PROMPT_VERSION } from './prompts/extract-v2.ts';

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
] as const;
export type ExtractionField = (typeof EXTRACTION_FIELDS)[number];

/** The fields a finding can drive a deadline, pay or filing fact with. */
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
};

/** The kinds of page the crawl keeps (PIPE-page-selection). */
export type ExtractionPageKind = 'site' | 'notice' | 'calendar' | 'roster';

/** The instruction blocks of pass A (PIPE-ai-runner prompt versions). */
export type ExtractPromptVersion = typeof EXTRACT_PROMPT_VERSION | typeof EXTRACT_V2_PROMPT_VERSION;

/** The fields only `extract-v2` asks for: `vacant_seats`, on notice and roster pages. */
export const EXTRACT_V2_FIELDS: ReadonlySet<ExtractionField> = new Set<ExtractionField>([
  'vacant_seats',
]);

const EXTRACT_V2_PAGE_KINDS: ReadonlySet<ExtractionPageKind> = new Set<ExtractionPageKind>([
  'notice',
  'roster',
]);

/** Notice and roster pages are asked with `extract-v2`; every other kind keeps `extract-v1`. */
export function extractPromptVersionFor(kind: ExtractionPageKind): ExtractPromptVersion {
  return EXTRACT_V2_PAGE_KINDS.has(kind) ? EXTRACT_V2_PROMPT_VERSION : EXTRACT_PROMPT_VERSION;
}

/** The fixed instruction block of a pass A prompt version. */
export function extractInstructions(version: ExtractPromptVersion): string {
  return version === EXTRACT_V2_PROMPT_VERSION ? EXTRACT_V2_INSTRUCTIONS : EXTRACT_V1_INSTRUCTIONS;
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
  /** Pass A's instruction block; absent means `extract-v1`, which never asks the v2 fields. */
  readonly promptVersion?: ExtractPromptVersion;
};

/** The page's prompt version, `extract-v1` when it names none. */
export function promptVersionOf(page: ExtractionPage): ExtractPromptVersion {
  return page.promptVersion ?? EXTRACT_PROMPT_VERSION;
}

/** The fields pass A asks of a page: its fields, less the v2 fields under `extract-v1`. */
export function askedFields(page: ExtractionPage): readonly ExtractionField[] {
  if (promptVersionOf(page) === EXTRACT_V2_PROMPT_VERSION) {
    return page.fields;
  }
  return page.fields.filter((field) => !EXTRACT_V2_FIELDS.has(field));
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

/** Pass A's request; throws PromptTooLargeError above the token limit. */
export function buildExtractionRequest(page: ExtractionPage): AiRequest {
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
    maxTokens: EXTRACTION_MAX_TOKENS,
    outputSchema: findingsJsonSchema(allowedFieldKeys(page.refs, askedFields(page))),
    estimatedPromptTokens,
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
      SECOND_PASS_V1_INSTRUCTIONS.length +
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
    system: SECOND_PASS_V1_INSTRUCTIONS,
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
