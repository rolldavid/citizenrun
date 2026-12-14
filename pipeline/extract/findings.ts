// The findings a parsed answer keeps (PIPE-grounding, PIPE-plausibility, PIPE-second-pass): each one
// grounded against the text that was sent, its value found in its quote, then checked for
// plausibility. A finding that fails a step is dropped and counted under its reason.
import { EXTRACTION_FIELDS, HOLDER_DETAIL_FIELDS } from '@citizenrun/ai';
import type { ExtractionField, ExtractionParse, SecondPassParse } from '@citizenrun/ai';
import {
  checkAgainstTemplate,
  checkDateInRange,
  checkElectionDateInRange,
  checkFee,
  checkHours,
  checkPay,
  checkSeats,
  checkSignatures,
  checkTerm,
} from '../lib/plausibility.ts';
import type { PlausibilityFailure } from '../lib/plausibility.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { FIELD_FORMAT, canonicalValue } from './canonical.ts';
import type { CanonicalValue } from './canonical.ts';
import type { Finding } from './findings-file.ts';
import { groundFinding, textKeys, valueInQuote } from './grounding.ts';
import type { TextKeys } from './grounding.ts';
import { namedHolder } from './holder-details.ts';
import type { QueueRef } from './queue.ts';

export type PlausibilityContext = {
  readonly today: string;
  readonly refsByRef: ReadonlyMap<string, QueueRef>;
  /** By office slug. */
  readonly officeRefs: ReadonlyMap<string, OfficeRefRow>;
};

/** The longest quote a findings file stores (`FindingSchema.quote`). */
const QUOTE_MAX = 2000;

type Grounded = {
  readonly ref: string;
  readonly field: ExtractionField;
  readonly value: CanonicalValue;
  readonly quote: string;
  readonly scanned: boolean;
};

const FIELDS: ReadonlySet<string> = new Set(EXTRACTION_FIELDS);

function count(dropped: Record<string, number>, reason: string, n = 1): void {
  dropped[reason] = (dropped[reason] ?? 0) + n;
}

/** Each run of control characters becomes one space; the tight key collapses it like whitespace. */
function storedQuote(quote: string): string {
  let out = '';
  let inRun = false;
  for (const char of quote) {
    const code = char.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f) {
      if (!inRun) out += ' ';
      inRun = true;
    } else {
      out += char;
      inRun = false;
    }
  }
  return out;
}

/** `<ref>.<field>` split at its first dot; null when the field is not an extraction field. */
function splitKey(key: string): { ref: string; field: ExtractionField } | null {
  const dot = key.indexOf('.');
  const field = key.slice(dot + 1);
  if (dot < 1 || !FIELDS.has(field)) {
    return null;
  }
  return { ref: key.slice(0, dot), field: field as ExtractionField };
}

/** The one pay period each ref's grounded findings state on this page; none when absent or mixed. */
function payPeriods(grounded: readonly Grounded[]): ReadonlyMap<string, string | null> {
  const periods = new Map<string, string | null>();
  for (const finding of grounded) {
    if (finding.field !== 'pay_period' || typeof finding.value !== 'string') continue;
    const known = periods.get(finding.ref);
    periods.set(finding.ref, known === undefined || known === finding.value ? finding.value : null);
  }
  return periods;
}

/** Twelve months of a monthly amount, so the annual limit holds a monthly one at a twelfth. */
const MONTHS_PER_YEAR = 12;

/**
 * PIPE-plausibility for one grounded finding, through the checks of `pipeline/lib/plausibility.ts`.
 * The pay period is the same ref's `pay_period` finding on this page.
 */
function plausibility(
  finding: Grounded,
  ctx: PlausibilityContext,
  period: string | null,
): PlausibilityFailure | null {
  const ref = ctx.refsByRef.get(finding.ref);
  const office = ref?.kind === 'office' ? (ctx.officeRefs.get(ref.key) ?? null) : null;
  const value = finding.value;
  if (FIELD_FORMAT[finding.field] === 'date') {
    return typeof value === 'string' ? checkDateInRange(value, ctx.today) : null;
  }
  if (finding.field === 'holder_term_end') {
    // A term end lies as far ahead as the office's next election may (PIPE-plausibility); a year
    // and month is checked at its first day.
    return typeof value === 'string'
      ? checkElectionDateInRange(
          value.length === 7 ? `${value}-01` : value,
          ctx.today,
          office?.term_years ?? null,
        )
      : null;
  }
  if (typeof value !== 'number') {
    return null;
  }
  const payRange = office?.pay_range ?? null;
  switch (finding.field) {
    case 'seats':
    case 'body_size':
      return (
        checkSeats({
          seats: finding.field === 'seats' ? value : null,
          body_size: finding.field === 'body_size' ? value : null,
          seats_up_next: null,
        }) ?? checkAgainstTemplate(finding.field, value, office?.template_seats ?? null)
      );
    case 'pay_annual':
      return checkPay(
        { pay_annual_cents: value, pay_amount_cents: null, pay_period: null },
        payRange,
      );
    case 'pay_amount':
      if (period === 'meeting' && payRange === null) {
        return checkPay(
          { pay_annual_cents: null, pay_amount_cents: value, pay_period: 'meeting' },
          null,
        );
      }
      // A yearly amount (or one with no period) is the annual figure, a monthly one twelve times
      // itself, and a per-meeting one is held to the office's range as it stands.
      return checkPay(
        {
          pay_annual_cents: period === 'month' ? value * MONTHS_PER_YEAR : value,
          pay_amount_cents: null,
          pay_period: null,
        },
        payRange,
      );
    case 'signatures':
      return checkSignatures(value, null);
    case 'term_years':
      return checkTerm(value);
    case 'hours_per_week':
      return checkHours(value);
    case 'filing_fee':
      return checkFee(value);
    case 'pay_period':
    case 'benefits':
    case 'full_time':
    case 'meeting_times':
    case 'election_date':
    case 'filing_opens':
    case 'filing_closes':
    case 'filing_closes_time':
    case 'where_to_file':
    case 'pay_change_note':
    case 'holder_name':
    case 'vacant_seats':
    case 'holder_seat':
      return null;
  }
}

/** The words that state a vacancy; a page that names a resignation alone states none. */
const VACANCY_WORD = /\bvacan(?:t|cy|cies)\b/iu;

/**
 * `vacant_seats`: kept only when its quote states the vacancy, and only for a single-seat
 * office, where it is the office's `vacant_seats_up_next`, capped at 1. Any other office's finding is
 * counted `vacancy_seat_unknown` and dropped. Returns the value kept, or null when dropped.
 */
function vacancyValue(
  finding: Grounded,
  ctx: PlausibilityContext,
  dropped: Record<string, number>,
): number | null {
  if (typeof finding.value !== 'number') {
    count(dropped, 'value_format');
    return null;
  }
  if (!VACANCY_WORD.test(finding.quote)) {
    count(dropped, 'vacancy_not_stated');
    return null;
  }
  const ref = ctx.refsByRef.get(finding.ref);
  const office = ref?.kind === 'office' ? ctx.officeRefs.get(ref.key) : undefined;
  if (office?.seats !== 1) {
    count(dropped, 'vacancy_seat_unknown');
    return null;
  }
  return Math.min(finding.value, 1);
}

/** The holder names each ref's grounded pass A findings state on this page. */
function holderNames(grounded: readonly Grounded[]): ReadonlyMap<string, readonly string[]> {
  const names = new Map<string, string[]>();
  for (const finding of grounded) {
    if (finding.field !== 'holder_name' || typeof finding.value !== 'string') continue;
    const list = names.get(finding.ref);
    if (list === undefined) names.set(finding.ref, [finding.value]);
    else list.push(finding.value);
  }
  return names;
}

function finish(
  grounded: readonly Grounded[],
  ctx: PlausibilityContext,
  dropped: Record<string, number>,
  pass: 'A' | 'B',
): Finding[] {
  const periods = payPeriods(grounded);
  const names = holderNames(grounded);
  const findings: Finding[] = [];
  for (const finding of grounded) {
    // Pass A: a holder's seat or term end is kept only when its quote names one of the page's
    // holders of that ref; pass B's are tied to pass A's names when the facts are built.
    if (
      pass === 'A' &&
      HOLDER_DETAIL_FIELDS.has(finding.field) &&
      namedHolder(names.get(finding.ref) ?? [], finding.quote) === null
    ) {
      count(dropped, 'holder_not_named');
      continue;
    }
    const failure = plausibility(finding, ctx, periods.get(finding.ref) ?? null);
    if (failure !== null) {
      count(dropped, `implausible:${failure.check}`);
      continue;
    }
    let value = finding.value;
    if (finding.field === 'vacant_seats') {
      const vacant = vacancyValue(finding, ctx, dropped);
      if (vacant === null) {
        continue;
      }
      value = vacant;
    }
    const quote = storedQuote(finding.quote);
    if (quote.length > QUOTE_MAX) {
      count(dropped, 'quote_too_long');
      continue;
    }
    findings.push({
      ref: finding.ref,
      field: finding.field,
      value: typeof value === 'object' ? [...value] : value,
      quote,
      scanned: finding.scanned,
    });
  }
  return findings;
}

function passA(
  parsed: Extract<ExtractionParse, { kind: 'findings' }>,
  keys: TextKeys | null,
  dropped: Record<string, number>,
): Grounded[] {
  if (parsed.unknownFields > 0) {
    count(dropped, 'unknown_field', parsed.unknownFields);
  }
  const grounded: Grounded[] = [];
  for (const finding of parsed.findings) {
    const key = splitKey(finding.field);
    if (key === null) {
      count(dropped, 'unknown_field');
      continue;
    }
    const result = groundFinding(key.field, finding.value, finding.quote, keys);
    if (!result.kept) {
      count(dropped, result.reason);
      continue;
    }
    grounded.push({ ...key, value: result.value, quote: finding.quote, scanned: result.scanned });
  }
  return grounded;
}

function passB(
  parsed: Extract<SecondPassParse, { kind: 'lines' }>,
  keys: TextKeys | null,
  dropped: Record<string, number>,
): Grounded[] {
  const grounded: Grounded[] = [];
  for (const line of parsed.lines) {
    if (line.citedTexts.length === 0) {
      count(dropped, 'no_citation');
      continue;
    }
    const canonical = canonicalValue(line.field, line.value);
    if (!canonical.ok) {
      count(dropped, 'value_format');
      continue;
    }
    // The API's cited_text is the quote: the first one that holds the value (PIPE-second-pass).
    const quote = line.citedTexts.find((cited) => valueInQuote(line.field, canonical.value, cited));
    if (quote === undefined) {
      count(dropped, 'value_not_in_quote');
      continue;
    }
    const result = groundFinding(line.field, line.value, quote, keys);
    if (!result.kept) {
      count(dropped, result.reason);
      continue;
    }
    grounded.push({
      ref: line.ref,
      field: line.field,
      value: result.value,
      quote,
      scanned: result.scanned,
    });
  }
  return grounded;
}

/**
 * The findings a parse keeps, and the dropped ones counted by reason. `text` is the stored text
 * that was sent, or null for a native PDF, whose values are kept as scanned without grounding.
 */
export function keptFindings(
  parsed: ExtractionParse | SecondPassParse,
  pass: 'A' | 'B',
  text: string | null,
  ctx: PlausibilityContext,
): { readonly findings: Finding[]; readonly dropped: Record<string, number> } {
  const dropped: Record<string, number> = {};
  const keys = text === null ? null : textKeys(text);
  let grounded: Grounded[] = [];
  if (pass === 'A' && parsed.kind === 'findings') {
    grounded = passA(parsed, keys, dropped);
  } else if (pass === 'B' && parsed.kind === 'lines') {
    grounded = passB(parsed, keys, dropped);
  }
  return { findings: finish(grounded, ctx, dropped, pass), dropped };
}
